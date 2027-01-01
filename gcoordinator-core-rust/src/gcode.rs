// The multiplication itself can round onto a half. Resolve those ties
// with the same decimal formatter as the exported G-code.
pub(crate) fn rounded(x: f64) -> f64 {
    let scaled = x * 100000.;
    if scaled.fract().abs() == 0.5 || scaled.abs() >= 4503599627370496. {
        format!("{x:.5}").parse().unwrap()
    } else {
        scaled.round() / 100000.
    }
}

#[test]
fn preview_matches_decimal_output() {
    for x in [-0.0, 0.015625, -0.000005, 1.234565, 89.999999] {
        assert_eq!(rounded(x), format!("{x:.5}").parse::<f64>().unwrap());
    }
}
