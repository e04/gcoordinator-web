use crate::compute;
use std::collections::{HashMap, VecDeque};
type Point = [f64; 2];

#[no_mangle]
pub extern "C" fn line_infill(spacing: f64, angle: f64) -> i32 {
    let (s, c) = angle.sin_cos();
    compute(|v| {
        let mut edges = Vec::new();
        let (mut low, mut high) = (f64::INFINITY, f64::NEG_INFINITY);
        for edge in v.chunks_exact(4) {
            let rotate = |x: f64, y: f64| [x * c + y * s, x * s - y * c];
            let a = rotate(edge[0], edge[1]);
            let b = rotate(edge[2], edge[3]);
            low = low.min(a[1]).min(b[1]);
            high = high.max(a[1]).max(b[1]);
            edges.push((a, b));
        }
        let first = (low / spacing).ceil();
        let last = (high / spacing).floor();
        if !first.is_finite() || !last.is_finite() || last - first > 2e6 {
            return None;
        }
        let mut out = Vec::new();
        let mut hits = Vec::new();
        for k in first as i64..=last as i64 {
            let v = k as f64 * spacing;
            hits.clear();
            for &([a, b], [x, y]) in &edges {
                if (b <= v) != (y <= v) {
                    hits.push(a + (v - b) / (y - b) * (x - a));
                }
            }
            hits.sort_by(f64::total_cmp);
            for pair in hits.chunks_exact(2) {
                if pair[1] - pair[0] >= 1e-5 {
                    for u in pair {
                        out.extend([u * c + v * s, u * s - v * c]);
                    }
                }
            }
        }
        Some(out)
    })
}

// Compute ray intersections once per scanline. Holes follow the same
// even-odd rule as independent polygon masks multiplied together.
#[no_mangle]
pub extern "C" fn gyroid(height: f64, spacing: f64, value: f64) -> i32 {
    compute(|edges| {
        use std::f64::consts::{FRAC_PI_4, PI, SQRT_2};
        let (s, c) = FRAC_PI_4.sin_cos();
        let period = PI * c * SQRT_2 / spacing;
        let bounds = |axis: usize| {
            let mut min = f64::INFINITY;
            let mut max = f64::NEG_INFINITY;
            for &v in edges.iter().skip(axis).step_by(2) {
                min = min.min(v);
                max = max.max(v);
            }
            (min, max, ((max - min) / 0.4) as usize)
        };
        let (xmin, xmax, nx) = bounds(0);
        let (ymin, ymax, ny) = bounds(1);
        if nx < 2 || ny < 2 {
            return Some(Vec::new());
        }
        let grid = |lo: f64, hi: f64, n: usize| {
            let step = (hi - lo) / (n - 1) as f64;
            (0..n)
                .map(|i| if i == n - 1 { hi } else { lo + i as f64 * step })
                .collect::<Vec<_>>()
        };
        let mut field = Vec::new();
        field.try_reserve_exact(nx.checked_mul(ny)?).ok()?;
        let xs = grid(xmin, xmax, nx);
        let ys = grid(ymin, ymax, ny);
        let (sz, cz) = (height * period).sin_cos();
        let mut hits = Vec::new();
        for &y in &ys {
            hits.clear();
            for e in edges.chunks_exact(4) {
                if (e[1] > y) != (e[3] > y) {
                    hits.push(e[0] + (y - e[1]) * (e[2] - e[0]) / (e[3] - e[1]));
                }
            }
            hits.sort_by(f64::total_cmp);
            for &x in &xs {
                let crossings = hits.len() - hits.partition_point(|&u| u <= x);
                if crossings % 2 == 0 {
                    field.push(f64::NAN);
                } else {
                    let (su, cu) = ((x * c + y * s) * period).sin_cos();
                    let (sv, cv) = ((-x * s + y * c) * period).sin_cos();
                    field.push(-(su * cv + sv * cz + sz * cu - value));
                }
            }
        }
        Some(contours(&xs, &ys, &field))
    })
}

// Preserve marching-squares case order and connection order used by the wheel.
const EDGES: [&[(usize, usize)]; 16] = [
    &[],
    &[(3, 0)],
    &[(0, 1)],
    &[(3, 1)],
    &[(1, 2)],
    &[(3, 0), (1, 2)],
    &[(0, 2)],
    &[(3, 2)],
    &[(2, 3)],
    &[(2, 0)],
    &[(0, 1), (2, 3)],
    &[(2, 1)],
    &[(1, 3)],
    &[(1, 0)],
    &[(0, 3)],
    &[],
];

fn contours(x: &[f64], y: &[f64], z: &[f64]) -> Vec<f64> {
    let (nx, ny, level) = (x.len(), y.len(), 0.);
    let mut cases: [Vec<_>; 16] = std::array::from_fn(|_| Vec::new());
    for i in 1..ny {
        for j in 1..nx {
            let k = i * nx + j;
            let h = [z[k - nx - 1], z[k - nx], z[k], z[k - 1]];
            if h.iter().any(|a| a.is_nan()) {
                continue;
            }
            let case = h
                .iter()
                .enumerate()
                .fold(0, |m, (b, &a)| m | (((a >= level) as usize) << b));
            if !EDGES[case].is_empty() {
                cases[case].push((i, j, h));
            }
        }
    }
    let mut segments = Vec::new();
    for (cells, pairs) in cases.iter().zip(EDGES) {
        for &(a, b) in pairs {
            for &(i, j, h) in cells {
                let corners = [
                    [x[j - 1], y[i - 1]],
                    [x[j], y[i - 1]],
                    [x[j], y[i]],
                    [x[j - 1], y[i]],
                ];
                let interp = |e: usize| -> Point {
                    let f = (e + 1) % 4;
                    let d = h[f] - h[e];
                    let t = if d.abs() < 1e-10 {
                        0.5
                    } else {
                        (level - h[e]) / d
                    };
                    std::array::from_fn(|k| corners[e][k] + t * (corners[f][k] - corners[e][k]))
                };
                segments.push([interp(a), interp(b)]);
            }
        }
    }
    connect(&segments)
}

fn connect(segments: &[[Point; 2]]) -> Vec<f64> {
    let key = |p: Point| p.map(|x| (x / 1e-8).round_ties_even() as i64);
    let mut adjacent = HashMap::new();
    for (i, segment) in segments.iter().enumerate() {
        for (j, &p) in segment.iter().enumerate() {
            adjacent
                .entry(key(p))
                .or_insert_with(Vec::new)
                .push((i, 1 - j));
        }
    }
    let mut used = vec![false; segments.len()];
    let mut out = Vec::new();
    for (i, &segment) in segments.iter().enumerate() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let mut path = VecDeque::from(segment);
        for back in [true, false] {
            loop {
                let end = if back { path[path.len() - 1] } else { path[0] };
                let Some(&(j, k)) = adjacent[&key(end)].iter().find(|(j, _)| !used[*j]) else {
                    break;
                };
                used[j] = true;
                if back {
                    path.push_back(segments[j][k]);
                } else {
                    path.push_front(segments[j][k]);
                }
            }
        }
        out.push(path.len() as f64);
        out.extend(path.into_iter().flatten());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contour_order_and_invalid_cells() {
        let x = [0., 1., 2.];
        let y = [0., 1.];
        let z = [-1., -1., -1., 1., 1., 1.];
        assert_eq!(contours(&x, &y, &z), [3., 2., 0.5, 1., 0.5, 0., 0.5]);
        let mut masked = z;
        masked[0] = f64::NAN;
        assert_eq!(contours(&x, &y, &masked), [2., 2., 0.5, 1., 0.5]);
    }
}
