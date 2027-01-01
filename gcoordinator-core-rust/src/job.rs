use crate::{
    gcode::rounded,
    geometry::distance,
    settings::{binding_schema, PathSettings},
    INPUT,
};
use serde::Deserialize;
use std::{cell::RefCell, fmt::Write};

#[derive(Deserialize)]
struct Path {
    settings: PathSettings,
    start: [f64; 3],
    end: [f64; 3],
    first: [String; 3],
    n: usize,
    coords: usize,
}
#[derive(Deserialize)]
struct Job {
    action: String,
    defaults: [String; 3],
    paths: Vec<Path>,
}

#[derive(Default)]
struct Output {
    text: String,
    moves: Vec<[f64; 4]>,
    // UTF-8 byte range and move range of each uninterrupted G1 block.
    blocks: Vec<[u32; 4]>,
    block_feeds: Vec<f64>,
}

fn same(a: &str, b: &str) -> bool {
    a == b || matches!((a.parse::<f64>(),b.parse::<f64>()),(Ok(x),Ok(y)) if x==y)
}
fn origin(x: f64, offset: f64, single: bool) -> f64 {
    if single {
        (x as f32 + offset as f32) as f64
    } else {
        x + offset
    }
}

// Keep decimal precision and integer zero as supplied by the Python caller.
fn negated(value: &str) -> String {
    if value == "0" {
        return "0".to_owned();
    }
    if let Some(abs) = value.strip_prefix('-') {
        return abs.to_owned();
    }
    format!("-{}", value.trim_start_matches('+'))
}

impl Output {
    fn header(&mut self, [nozzle, bed, fan]: &[String; 3]) {
        write!(self.text,"\nM140 S{bed} \nM190 S{bed} \nM104 S{nozzle} \nM109 S{nozzle} \nM106 S{fan} \nM83 ;relative extrusion mode \n").unwrap();
    }
    fn apply(&mut self, p: &Path, defaults: &[String; 3]) {
        for ((code, v), d) in [104, 140, 106]
            .iter()
            .zip(&p.settings.temperatures)
            .zip(defaults)
        {
            if !same(v, d) {
                writeln!(self.text, "M{code} S{v} ").unwrap()
            }
        }
    }
    fn approach(&mut self, p: &Path) {
        let [x, y, z] = &p.first;
        writeln!(self.text, "G1 F{} X{x} Y{y} Z{z}", p.settings.travel).unwrap();
    }
    fn travel(&mut self, a: &Path, b: &Path) {
        self.text.push_str("G91\n");
        let s = &a.settings;
        if s.retraction {
            let v = negated(&s.retraction_distance);
            writeln!(self.text, "G1 E{v}").unwrap()
        }
        if s.z_hop {
            let v = &s.z_hop_distance;
            writeln!(self.text, "G0 Z{v}").unwrap()
        }
        let delta = |i: usize| b.start[i] - a.end[i];
        writeln!(
            self.text,
            "G0 F{} X{:.5} Y{:.5} Z{:.5}",
            b.settings.travel,
            delta(0),
            delta(1),
            delta(2)
        )
        .unwrap();
        if s.z_hop {
            let v = negated(&s.z_hop_distance);
            writeln!(self.text, "G0 Z{v}").unwrap()
        }
        if s.retraction {
            let v = &s.unretraction_distance;
            writeln!(self.text, "G1 E{v}").unwrap()
        }
        self.text.push_str("G90 \nM83 \n");
    }

    // A path packs XYZ/rotation/tilt rows, independent distance coordinates,
    // then subdivision counts for rotating beds.
    fn print(&mut self, p: &Path, input: &mut &[f64]) -> Option<()> {
        let s = &p.settings;
        let width = if s.mode == 0 { 3 } else { 5 };
        let (rows, tail) = input.split_at_checked(p.n.checked_mul(width)?)?;
        let (coords, tail) = tail.split_at_checked(p.coords.checked_mul(3)?)?;
        let (counts, rest) =
            tail.split_at_checked(if s.mode >= 2 { p.n.checked_sub(1)? } else { 0 })?;
        *input = rest;
        let (area, den, mul) = s.factors();
        let mut i = 0;
        let start = self.text.len();
        let first = self.moves.len();
        let preview = matches!(s.tilt.as_str(), "" | "A" | "B" | "C")
            && matches!(s.rot.as_str(), "" | "A" | "B" | "C")
            && (s.tilt.is_empty() || s.tilt != s.rot)
            && !s.speed.contains(['e', 'E'])
            && s.speed.parse::<f64>().is_ok_and(f64::is_finite);
        for (j, row) in rows.chunks_exact(width).skip(1).enumerate() {
            let mut length = 0.;
            for _ in 0..counts.get(j).copied().unwrap_or(1.) as usize {
                let a = coords.get(i..i + 3)?;
                let b = coords.get(i + 3..i + 6)?;
                length += if s.single {
                    let d = |k: usize| (a[k] as f32 - b[k] as f32).powi(2);
                    (d(0) + d(1) + d(2)).sqrt() as f64
                } else {
                    distance(a, b)
                };
                i += 3;
            }
            let e = area * length / den * mul;
            let x = origin(row[0], s.origin[0], s.x_single);
            let y = origin(row[1], s.origin[1], s.y_single);
            let z = row[2];
            if ![x, y, z, e].iter().chain(row).all(|a| a.is_finite()) {
                return None;
            }
            write!(self.text, "G1 F{} X{x:.5} Y{y:.5} Z{z:.5} ", s.speed).unwrap();
            if s.mode != 0 && !s.tilt.is_empty() {
                write!(self.text, "{}{:.5} ", s.tilt, row[4] + s.tilt_offset).unwrap()
            }
            if s.mode != 0 && !s.rot.is_empty() {
                // The BedRotate API historically sends tilt on the rotary code.
                let angle = if s.mode == 2 { row[4] } else { row[3] };
                write!(self.text, "{}{:.5} ", s.rot, angle + s.rot_offset).unwrap()
            }
            writeln!(self.text, "E{e:.5}").unwrap();
            if preview {
                self.moves.push([x, y, z, e].map(rounded))
            }
        }
        if self.moves.len() > first {
            self.blocks.push([
                start as u32,
                self.text.len() as u32,
                first as u32,
                self.moves.len() as u32,
            ]);
            self.block_feeds.push(s.speed.parse::<f64>().unwrap_or(0.));
        }
        Some(())
    }
    fn run(&mut self, job: Job, mut input: &[f64]) -> Option<()> {
        let paths = &job.paths;
        match job.action.as_str() {
            "header" => self.header(&job.defaults),
            "apply" => self.apply(paths.first()?, &job.defaults),
            "approach" => self.approach(paths.first()?),
            "travel" => self.travel(paths.first()?, paths.get(1)?),
            "print" => self.print(paths.first()?, &mut input)?,
            "generate" | "body" => {
                if job.action == "generate" {
                    self.header(&job.defaults)
                }
                self.approach(paths.first()?);
                for (i, p) in paths.iter().enumerate() {
                    self.apply(p, &job.defaults);
                    self.print(p, &mut input)?;
                    if let Some(next) = paths.get(i + 1) {
                        self.travel(p, next)
                    }
                }
            }
            _ => return None,
        }
        Some(())
    }
}

thread_local! {
 static META:RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};
 static RESULT:RefCell<Output>=RefCell::default();
}
#[no_mangle]
pub extern "C" fn reserve_meta(n: usize) -> *mut u8 {
    META.with_borrow_mut(|m| {
        m.resize(n, 0);
        m.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn render() -> i32 {
    RESULT.with_borrow_mut(|o| {
        o.text.clear();
        o.moves.clear();
        o.blocks.clear();
        o.block_feeds.clear();
        let Ok(job) = META.with_borrow(|m| serde_json::from_slice(m)) else {
            return -1;
        };
        if INPUT.with_borrow(|v| o.run(job, v)).is_none() {
            return -1;
        }
        o.text.len() as i32
    })
}
#[no_mangle]
pub extern "C" fn defaults() -> usize {
    RESULT.with_borrow_mut(|o| {
        o.text.clear();
        o.moves.clear();
        o.blocks.clear();
        o.block_feeds.clear();
        o.text = binding_schema();
        o.text.len()
    })
}
#[no_mangle]
pub extern "C" fn output() -> *const u8 {
    RESULT.with_borrow(|o| o.text.as_ptr())
}
#[no_mangle]
pub extern "C" fn blocks() -> *const [u32; 4] {
    RESULT.with_borrow(|o| o.blocks.as_ptr())
}
#[no_mangle]
pub extern "C" fn block_count() -> usize {
    RESULT.with_borrow(|o| o.blocks.len())
}
#[no_mangle]
pub extern "C" fn moves() -> *const [f64; 4] {
    RESULT.with_borrow(|o| o.moves.as_ptr())
}

// Reuse rounded coordinates only for a byte-identical render. Custom Python
// output and edited programs always go through the text scanner.
pub(crate) fn with_preview<T>(
    source: &[u8],
    f: impl FnOnce(&[[u32; 4]], &[f64], &[[f64; 4]]) -> T,
) -> T {
    RESULT.with_borrow(|o| {
        if source == o.text.as_bytes() {
            f(&o.blocks, &o.block_feeds, &o.moves)
        } else {
            f(&[], &[], &[])
        }
    })
}
