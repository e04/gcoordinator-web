use crate::compute;

pub fn distance(a: &[f64], b: &[f64]) -> f64 {
    let d = |i: usize| (b[i] - a[i]).powi(2);
    (d(0) + d(1) + d(2)).sqrt()
}

#[no_mangle]
pub extern "C" fn path_coords() -> i32 {
    compute(|v| {
        let n = v.len() / 3;
        let mut xyz = Vec::with_capacity(v.len());
        for i in 0..n {
            xyz.extend([v[i], v[n + i], v[2 * n + i]]);
        }
        Some(xyz)
    })
}

// Parameters precede packed XYZ triples. move translates before rotating.
#[no_mangle]
pub extern "C" fn transform(kind: u32) -> i32 {
    compute(|v| {
        let (p, points) = v.split_at_checked(12)?;
        let mut p: [f64; 12] = p.try_into().ok()?;
        if kind == 1 {
            let (s, c) = p[0].sin_cos();
            p[0] = c;
            p[1] = s;
        } else if kind == 2 {
            let (u, a) = p[3].sin_cos();
            let (v, b) = p[4].sin_cos();
            let (w, c) = p[5].sin_cos();
            p[3..].copy_from_slice(&[
                c * b,
                c * v * u - w * a,
                c * v * a + w * u,
                w * b,
                w * v * u + c * a,
                w * v * a - c * u,
                -v,
                b * u,
                b * a,
            ]);
        }
        let mut out = Vec::with_capacity(points.len());
        for q in points.chunks_exact(3) {
            match kind {
                0 => out.extend((0..3).map(|i| q[i] * p[i])),
                1 => out.extend([p[0] * q[0] + p[1] * q[1], -p[1] * q[0] + p[0] * q[1], q[2]]),
                2 => {
                    for row in p[3..].chunks_exact(3) {
                        out.push((0..3).map(|i| row[i] * (q[i] + p[i])).sum())
                    }
                }
                _ => return None,
            }
        }
        Some(out)
    })
}

#[no_mangle]
pub extern "C" fn offset(amount: f64, closed: bool) -> i32 {
    compute(|v| {
        let n = v.len() / 3;
        if n < 2 {
            return None;
        }
        let point = |i: usize| &v[3 * i..3 * i + 3];
        let normal = |a: usize, b: usize| {
            let (a, b) = (point(a), point(b));
            let x = b[1] - a[1];
            let y = a[0] - b[0];
            let d = (x * x + y * y).sqrt();
            [x / d, y / d]
        };
        let mut out = Vec::with_capacity(v.len());
        for i in 0..n {
            let j = if closed { i % (n - 1) } else { i };
            let left = if closed {
                (j + n - 2) % (n - 1)
            } else {
                j.saturating_sub(1)
            };
            let right = if closed {
                (j + 1) % (n - 1)
            } else {
                (j + 1).min(n - 1)
            };
            let a = if j == left {
                normal(j, right)
            } else {
                normal(left, j)
            };
            let b = if j == right { a } else { normal(j, right) };
            let phi = (a[0] * b[0] + a[1] * b[1]).clamp(-1., 1.).acos();
            let length = amount / ((std::f64::consts::TAU - phi - std::f64::consts::PI) / 2.).sin();
            let (x, y) = (a[0] + b[0], a[1] + b[1]);
            let d = (x * x + y * y).sqrt();
            if d == 0. || !d.is_finite() {
                return None;
            }
            out.extend([
                point(j)[0] + length * (x / d),
                point(j)[1] + length * (y / d),
                point(i)[2],
            ]);
        }
        Some(out)
    })
}

// Select by original index on ties, just like PathList.sort_paths.
#[no_mangle]
pub extern "C" fn sort_paths() -> i32 {
    compute(|v| {
        let paths: Vec<_> = v.chunks_exact(6).collect();
        let mut remaining: Vec<_> = (1..paths.len()).collect();
        let mut order = vec![0.];
        let mut current = *paths.first()?;
        while !remaining.is_empty() {
            let mut best = None;
            let mut shortest = f64::INFINITY;
            for (i, &j) in remaining.iter().enumerate() {
                let d = distance(&current[3..], paths[j]);
                if d < shortest {
                    best = Some(i);
                    shortest = d;
                }
            }
            let j = remaining.remove(best?);
            current = paths[j];
            order.push(j as f64);
        }
        Some(order)
    })
}
