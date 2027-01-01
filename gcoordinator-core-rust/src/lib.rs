mod analysis;
pub mod gcode;
pub mod geometry;
pub mod infill;
mod job;
mod parser;
pub mod kinematics;
pub mod settings;
use std::cell::RefCell;

// One synchronous operation per worker. All sizes are in f64 elements.
thread_local! {
 static INPUT:RefCell<Vec<f64>>=const {RefCell::new(Vec::new())};
 static RESULT:RefCell<Vec<f64>>=const {RefCell::new(Vec::new())};
}

#[no_mangle]
pub extern "C" fn reserve_input(n: usize) -> *mut f64 {
    INPUT.with_borrow_mut(|v| {
        v.resize(n, 0.);
        v.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn result_ptr() -> *const f64 {
    RESULT.with_borrow(|v| v.as_ptr())
}

fn compute(f: impl FnOnce(&[f64]) -> Option<Vec<f64>>) -> i32 {
    INPUT.with_borrow(|v| match f(v) {
        None => -1,
        Some(out) => RESULT.with_borrow_mut(|r| {
            *r = out;
            r.len() as i32
        }),
    })
}
