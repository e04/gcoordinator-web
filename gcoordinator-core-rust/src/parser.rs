// All coordinates used by geometry and bounds are physical millimetres.
use crate::analysis::{analyze_toolpath, AnalysisOutput, TravelMove};
use serde::Serialize;
use std::{
    cell::RefCell,
    collections::VecDeque,
    f64::consts::{FRAC_PI_2, TAU},
};

type Point = [f64; 3];
#[derive(Default)]
struct Words {
    op: (u8, u16),
    values: [Option<f64>; 26],
}
impl Words {
    fn get(&self, key: u8) -> Option<f64> {
        self.values[(key - b'A') as usize]
    }
    fn has(&self, keys: &[u8]) -> bool {
        keys.iter().any(|&k| self.get(k).is_some())
    }
}

fn skip(s: &mut &[u8]) -> Result<(), ()> {
    loop {
        *s = s.trim_ascii_start();
        match s.first() {
            Some(b'(') => *s = &s[s.iter().position(|&c| c == b')').ok_or(())? + 1..],
            Some(b';' | b'*') => *s = &[],
            _ => return Ok(()),
        }
    }
}

fn scan(mut s: &[u8]) -> Result<Option<Words>, ()> {
    let mut w = Words::default();
    let mut numbered = false;
    loop {
        skip(&mut s)?;
        let Some((&c, rest)) = s.split_first() else {
            break;
        };
        let key = c.to_ascii_uppercase();
        if !key.is_ascii_uppercase() {
            return Err(());
        }
        s = rest;
        skip(&mut s)?;
        let start = s;
        if matches!(s.first(), Some(b'+' | b'-')) {
            s = &s[1..]
        }
        while s.first().is_some_and(u8::is_ascii_digit) {
            s = &s[1..]
        }
        if s.first() == Some(&b'.') {
            s = &s[1..];
            while s.first().is_some_and(u8::is_ascii_digit) {
                s = &s[1..]
            }
        }
        let token = std::str::from_utf8(&start[..start.len() - s.len()]).map_err(|_| ())?;
        if w.op.0 == 0 {
            if key == b'N' && !numbered {
                token.parse::<u32>().map_err(|_| ())?;
                numbered = true;
                continue;
            }
            if !matches!(key, b'G' | b'M') {
                return Err(());
            }
            w.op = (key, token.parse().map_err(|_| ())?);
        } else {
            let v = token.parse::<f64>().map_err(|_| ())?;
            if !v.is_finite()
                || matches!(key, b'G' | b'M')
                || w.values[(key - b'A') as usize].replace(v).is_some()
            {
                return Err(());
            }
        }
    }
    Ok((w.op.0 != 0).then_some(w))
}

#[derive(Default)]
struct Machine {
    pos: Point,
    offset: Point,
    e: f64,
    feedrate: f64,
    time: f64,
    relative: bool,
    relative_e: bool,
    unsupported_plane: bool,
}
#[derive(Default)]
struct Preview {
    positions: Vec<f32>,
    lines: Vec<u32>,
    warnings: Vec<u32>,
    extrusions: Vec<f32>,
    feedrates: Vec<f32>,
    timestamps: Vec<f32>,
    travels: Vec<TravelMove>,
    analysis: AnalysisOutput,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Job {
    bed: f64,
    nozzle: f64,
    fan: f64,
    body_start: usize,
    min: Point,
    max: Point,
    end_pos: Point,
    end_trail: Vec<Point>,
    max_nozzle: f64,
    max_bed: f64,
    hits_cutter_zone: bool,
    has_offset: bool,
}

fn dist3(a: Point, b: Point) -> f64 {
    ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt()
}

fn sample_end_trail(trail: &VecDeque<Point>, max_len: f64) -> Vec<Point> {
    if trail.len() < 2 {
        return Vec::new();
    }
    let mut result = vec![*trail.back().unwrap()];
    let mut total = 0.;
    let mut last_kept = result[0];
    let mut prev = result[0];
    for &p in trail.iter().rev().skip(1) {
        let seg = dist3(prev, p);
        if seg <= 1e-9 {
            continue;
        }
        if total + seg >= max_len {
            let t = (max_len - total) / seg;
            result.push([
                prev[0] + (p[0] - prev[0]) * t,
                prev[1] + (p[1] - prev[1]) * t,
                prev[2] + (p[2] - prev[2]) * t,
            ]);
            return result;
        }
        total += seg;
        if dist3(last_kept, p) >= 0.25 {
            result.push(p);
            last_kept = p;
        }
        prev = p;
    }
    if result.last() != Some(&prev) {
        result.push(prev);
    }
    result
}

fn crosses([x, y, _]: Point, [nx, ny, _]: Point) -> bool {
    // Include tangencies despite rounding at circular extrema.
    const X: f64 = 18. + 1e-10;
    const Y: f64 = 28. + 1e-10;
    if x.min(nx) > X || y.min(ny) > Y {
        return false;
    }
    (x <= X && y <= Y) || (nx <= X && ny <= Y) || y + (ny - y) * (X - x) / (nx - x) <= Y
}

type Emit<'a> = dyn FnMut(Point, Point, bool, f64, f64, f64) + 'a;
impl Machine {
    fn execute(&mut self, w: &Words, emit: &mut Emit) -> Result<(), ()> {
        match w.op {
            (b'G', 90 | 91) => {
                self.relative = w.op.1 == 91;
                self.relative_e = self.relative;
            }
            (b'M', 82 | 83) => self.relative_e = w.op.1 == 83,
            (b'G', 17..=19) => {
                self.unsupported_plane = w.op.1 != 17;
                if self.unsupported_plane {
                    return Err(());
                }
            }
            (b'M', 104 | 106 | 107 | 109 | 140 | 190 | 400) | (b'G', 4 | 21) => (),
            (b'G', 92) => {
                for (i, &k) in b"XYZ".iter().enumerate() {
                    if let Some(v) = w.get(k) {
                        self.offset[i] = self.pos[i] - v
                    }
                }
                if let Some(v) = w.get(b'E') {
                    self.e = v
                }
            }
            (b'G', op @ 0..=3) => {
                if let Some(f) = w.get(b'F') {
                    if f > 0. {
                        self.feedrate = f;
                    }
                }
                let xyz = b"XYZ".map(|k| w.get(k));
                self.motion(op, xyz, w.get(b'E'), Some(w), emit)?;
            }
            _ => return Err(()),
        }
        Ok(())
    }

    fn motion(
        &mut self,
        op: u16,
        xyz: [Option<f64>; 3],
        e: Option<f64>,
        words: Option<&Words>,
        emit: &mut Emit,
    ) -> Result<(), ()> {
        let mut end = self.pos;
        for (i, value) in xyz.into_iter().enumerate() {
            if let Some(v) = value {
                end[i] = v + if self.relative {
                    self.pos[i]
                } else {
                    self.offset[i]
                };
            }
        }
        let next_e = e.map_or(self.e, |v| if self.relative_e { self.e + v } else { v });
        if !next_e.is_finite() || end.iter().any(|v| !(*v as f32).is_finite()) {
            return Err(());
        }
        let delta_e = next_e - self.e;
        let extrude = op != 0 && delta_e > 0.;
        let feed = self.feedrate;
        let time = &mut self.time;
        let mut emit_timed = |a: Point, b: Point, print: bool, de: f64| {
            let len = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2) + (b[2] - a[2]).powi(2)).sqrt();
            if feed > 0. && len > 0. {
                *time += len / (feed / 60.);
            }
            emit(a, b, print, de, feed, *time);
        };
        if op >= 2 {
            if self.unsupported_plane {
                return Err(());
            }
            arc(
                self.pos,
                end,
                words.ok_or(())?,
                op == 2,
                extrude,
                if extrude { delta_e } else { 0. },
                &mut emit_timed,
            )?;
        } else if xyz.iter().any(Option::is_some) && self.pos != end {
            emit_timed(self.pos, end, extrude, if extrude { delta_e } else { 0. });
        }
        self.pos = end;
        self.e = next_e;
        Ok(())
    }
}

// G17 XY plane. I/J are offsets from the start, negative R selects the long arc.
fn arc(
    start: Point,
    end: Point,
    w: &Words,
    cw: bool,
    extrude: bool,
    delta_e: f64,
    emit: &mut dyn FnMut(Point, Point, bool, f64),
) -> Result<(), ()> {
    let [x, y, z] = start;
    let [nx, ny, nz] = end;
    let dir = if cw { -1. } else { 1. };
    if w.has(b"KP") {
        return Err(());
    }
    let (cx, cy) = if let Some(r) = w.get(b'R') {
        let (dx, dy) = (nx - x, ny - y);
        let chord = dx.hypot(dy);
        if w.has(b"IJ") || chord == 0. || chord > 2. * r.abs() {
            return Err(());
        }
        let h = dir * r.signum() * (r * r - chord * chord / 4.).sqrt() / chord;
        ((x + nx) / 2. - dy * h, (y + ny) / 2. + dx * h)
    } else {
        (x + w.get(b'I').unwrap_or(0.), y + w.get(b'J').unwrap_or(0.))
    };
    let radius = (x - cx).hypot(y - cy);
    if !radius.is_finite() || radius == 0. || (radius - (nx - cx).hypot(ny - cy)).abs() > 0.01 {
        return Err(());
    }
    let a = (y - cy).atan2(x - cx);
    let distance = |angle: f64| (dir * (angle - a)).rem_euclid(TAU);
    let sweep = if x == nx && y == ny {
        TAU
    } else {
        distance((ny - cy).atan2(nx - cx))
    };
    // Split at axis extrema and the cutter boundary so bounds do not depend
    // on preview tessellation. Limit chord error to 0.01 mm.
    let edge = ((18. - cx) / radius).acos();
    let mut cuts = [0., FRAC_PI_2, 2. * FRAC_PI_2, 3. * FRAC_PI_2, edge, -edge].map(distance);
    cuts.sort_unstable_by(f64::total_cmp);
    let step = (2. * (1. - 0.01 / radius).clamp(-1., 1.).acos()).min(0.15);
    if sweep == 0. || sweep / step > 65536. {
        return Err(());
    }
    let mut prev = start;
    let mut from = 0.;
    let mut prev_t = 0.;
    for to in cuts
        .into_iter()
        .filter(|&v| v > 0. && v < sweep)
        .chain([sweep])
    {
        let count = ((to - from) / step).ceil() as usize;
        for i in 1..=count {
            let t = from + (to - from) * i as f64 / count as f64;
            let (sin, cos) = (a + dir * t).sin_cos();
            let p = if to == sweep && i == count {
                end
            } else {
                [
                    cx + radius * cos,
                    cy + radius * sin,
                    z + (nz - z) * t / sweep,
                ]
            };
            if prev != p {
                let seg_e = if extrude {
                    delta_e * (t - prev_t) / sweep
                } else {
                    0.
                };
                emit(prev, p, extrude, seg_e)
            }
            prev = p;
            prev_t = t;
        }
        from = to;
    }
    Ok(())
}

impl Preview {
    fn emit(&mut self, line: u32) -> impl FnMut(Point, Point, bool, f64, f64, f64) + '_ {
        move |a, b, print, de, feed, time| {
            let a32 = a.map(|v| v as f32);
            let b32 = b.map(|v| v as f32);
            if print {
                self.positions.extend(a32);
                self.positions.extend(b32);
                self.lines.push(line);
                self.extrusions.push(de as f32);
                self.feedrates.push(feed as f32);
                self.timestamps.push(time as f32);
            } else if !self.lines.is_empty() {
                self.travels.push(TravelMove {
                    a: a32,
                    b: b32,
                    after_segment: self.lines.len(),
                });
            }
        }
    }
}

fn preview(
    source: &[u8],
    blocks: &[[u32; 4]],
    block_feeds: &[f64],
    moves: &[[f64; 4]],
    out: &mut Preview,
) {
    out.positions.clear();
    out.lines.clear();
    out.warnings.clear();
    out.extrusions.clear();
    out.feedrates.clear();
    out.timestamps.clear();
    out.travels.clear();
    out.analysis = AnalysisOutput::default();
    let mut machine = Machine::default();
    let mut blocks = blocks.iter().zip(block_feeds.iter().copied()).peekable();
    let mut offset = 0;
    let mut line = 0;
    while offset < source.len() {
        if let Some(&(&[start, end, first, last], block_feed)) = blocks.peek() {
            if offset == start as usize {
                blocks.next();
                if block_feed > 0. {
                    machine.feedrate = block_feed;
                }
                for &[x, y, z, e] in &moves[first as usize..last as usize] {
                    if machine
                        .motion(1, [x, y, z].map(Some), Some(e), None, &mut out.emit(line))
                        .is_err()
                    {
                        out.warnings.push(line)
                    }
                    line += 1;
                }
                offset = end as usize;
                continue;
            }
        }
        let row = source[offset..].split(|&c| c == b'\n').next().unwrap();
        let result = scan(row).and_then(|w| match w {
            Some(w) => machine.execute(&w, &mut out.emit(line)),
            None => Ok(()),
        });
        if result.is_err() {
            out.warnings.push(line)
        }
        offset += row.len() + 1;
        line += 1;
    }
}

fn read_job(source: &str) -> Option<Job> {
    let mut rows = source.split_inclusive('\n');
    let mut bytes = 0;
    let mut settings = [0.; 6];
    for (i, op) in [140, 190, 104, 109, 106, 83].into_iter().enumerate() {
        let row = loop {
            let row = rows.next()?;
            bytes += row.len();
            if !row.trim().is_empty() {
                break row;
            }
        };
        let w = scan(row.as_bytes()).ok()??;
        if w.op != (b'M', op) || w.values.iter().flatten().count() != usize::from(op != 83) {
            return None;
        }
        if op != 83 {
            settings[i] = w.get(b'S')?;
            if settings[i] < 0. {
                return None;
            }
        }
    }
    let [bed, wait_bed, nozzle, wait_nozzle, fan, _] = settings;
    if bed != wait_bed || nozzle != wait_nozzle {
        return None;
    }
    let mut job = Job {
        bed,
        nozzle,
        fan,
        body_start: source[..bytes].encode_utf16().count(),
        min: [f64::INFINITY; 3],
        max: [f64::NEG_INFINITY; 3],
        end_pos: [0.; 3],
        end_trail: Vec::new(),
        max_bed: bed,
        max_nozzle: nozzle,
        hits_cutter_zone: false,
        has_offset: false,
    };
    let mut machine = Machine {
        relative_e: true,
        ..Default::default()
    };
    const MAX_TRAIL_LEN: f64 = 10.0;
    let mut trail: VecDeque<Point> = VecDeque::new();
    let mut trail_len = 0.;
    for row in rows {
        let Some(w) = scan(row.as_bytes()).ok()? else {
            continue;
        };
        // Presets cannot validate auxiliary axes or unknown motion parameters.
        let allowed: &[u8] = match w.op {
            (b'G', 0 | 1) => b"XYZEF",
            (b'G', 2 | 3) => b"XYZEFIJR",
            (b'G', 92) => b"XYZE",
            (b'G', 4) => b"PS",
            (b'M', 104 | 140) => b"S",
            (b'M', 109 | 190) => b"SR",
            (b'M', 106 | 107) => b"SP",
            _ => b"",
        };
        if w.values
            .iter()
            .enumerate()
            .any(|(i, v)| v.is_some() && !allowed.contains(&(b'A' + i as u8)))
        {
            return None;
        }
        if w.has(b"S") && w.has(b"R") {
            return None;
        }
        match w.op {
            (b'M', 104 | 109) => job.max_nozzle = job.max_nozzle.max(w.get(b'S').or(w.get(b'R'))?),
            (b'M', 140 | 190) => job.max_bed = job.max_bed.max(w.get(b'S').or(w.get(b'R'))?),
            _ => (),
        }
        machine
            .execute(&w, &mut |prev, p, extrude, _, _, _| {
                // The first travel establishes the position. Its origin is synthetic.
                job.hits_cutter_zone |= if job.min[0].is_infinite() {
                    crosses(p, p)
                } else {
                    crosses(prev, p)
                };
                for (i, &v) in p.iter().enumerate() {
                    job.min[i] = job.min[i].min(v);
                    job.max[i] = job.max[i].max(v);
                }
                if extrude {
                    if trail.back() != Some(&prev) {
                        trail.clear();
                        trail_len = 0.;
                        trail.push_back(prev);
                    }
                    if let Some(&last) = trail.back() {
                        trail_len += dist3(last, p);
                    }
                    trail.push_back(p);
                    while trail.len() > 2 {
                        let seg = dist3(trail[0], trail[1]);
                        if trail_len - seg >= MAX_TRAIL_LEN {
                            trail.pop_front();
                            trail_len -= seg;
                        } else {
                            break;
                        }
                    }
                } else {
                    trail.clear();
                    trail_len = 0.;
                }
            })
            .ok()?;
    }
    job.has_offset = machine.offset != [0.; 3];
    job.end_pos = machine.pos;
    job.end_trail = sample_end_trail(&trail, 8.0);
    job.min[0].is_finite().then_some(job)
}

thread_local! {
    static SOURCE:RefCell<Vec<u8>>=RefCell::default();
    static PATH:RefCell<Preview>=RefCell::default();
    static PROFILE:RefCell<Vec<u8>>=RefCell::default();
}

#[no_mangle]
pub extern "C" fn reserve_source(len: usize) -> *mut u8 {
    SOURCE.with_borrow_mut(|s| {
        s.resize(len, 0);
        s.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn parse_gcode(cached: bool) -> usize {
    SOURCE.with_borrow(|s| {
        PATH.with_borrow_mut(|p| {
            if cached {
                crate::job::with_preview(s, |blocks, feeds, moves| {
                    preview(s, blocks, feeds, moves, p)
                });
            } else {
                preview(s, &[], &[], &[], p);
            }
            p.lines.len()
        })
    })
}
#[no_mangle]
pub extern "C" fn positions_ptr() -> *const f32 {
    PATH.with_borrow(|p| p.positions.as_ptr())
}
#[no_mangle]
pub extern "C" fn lines_ptr() -> *const u32 {
    PATH.with_borrow(|p| p.lines.as_ptr())
}
#[no_mangle]
pub extern "C" fn warnings_ptr() -> *const u32 {
    PATH.with_borrow(|p| p.warnings.as_ptr())
}
#[no_mangle]
pub extern "C" fn warning_count() -> usize {
    PATH.with_borrow(|p| p.warnings.len())
}
#[no_mangle]
pub extern "C" fn analyze_toolpath_wasm(
    nozzle_diameter: f32,
    layer_height: f32,
    extrusion_multiplier: f32,
    filament_diameter: f32,
) -> usize {
    PATH.with_borrow_mut(|p| {
        p.analysis = analyze_toolpath(
            &p.positions,
            &p.extrusions,
            &p.feedrates,
            &p.timestamps,
            &p.travels,
            nozzle_diameter,
            layer_height,
            extrusion_multiplier,
            filament_diameter,
        );
        p.analysis.overhang.len()
    })
}
#[no_mangle]
pub extern "C" fn overhang_risks_ptr() -> *const f32 {
    PATH.with_borrow(|p| p.analysis.overhang.as_ptr())
}
#[no_mangle]
pub extern "C" fn collision_risks_ptr() -> *const f32 {
    PATH.with_borrow(|p| p.analysis.collision.as_ptr())
}
#[no_mangle]
pub extern "C" fn flow_risks_ptr() -> *const f32 {
    PATH.with_borrow(|p| p.analysis.flow.as_ptr())
}
#[no_mangle]
pub extern "C" fn cooling_risks_ptr() -> *const f32 {
    PATH.with_borrow(|p| p.analysis.cooling.as_ptr())
}
#[no_mangle]
pub extern "C" fn travel_collision_count() -> usize {
    PATH.with_borrow(|p| p.analysis.travel_collision_risks.len())
}
#[no_mangle]
pub extern "C" fn travel_collision_positions_ptr() -> *const f32 {
    PATH.with_borrow(|p| p.analysis.travel_collision_positions.as_ptr())
}
#[no_mangle]
pub extern "C" fn travel_collision_risks_ptr() -> *const f32 {
    PATH.with_borrow(|p| p.analysis.travel_collision_risks.as_ptr())
}
#[no_mangle]
pub extern "C" fn inspect_job() -> usize {
    SOURCE.with_borrow(|s| {
        PROFILE.with_borrow_mut(|data| {
            data.clear();
            let Some(job) = std::str::from_utf8(s).ok().and_then(read_job) else {
                return 0;
            };
            serde_json::to_writer(&mut *data, &job).unwrap();
            data.len()
        })
    })
}
#[no_mangle]
pub extern "C" fn profile_ptr() -> *const u8 {
    PROFILE.with_borrow(|p| p.as_ptr())
}
