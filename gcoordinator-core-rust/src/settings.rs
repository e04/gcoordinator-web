use serde::Deserialize;
use std::f64::consts::PI;

pub const DEFAULTS: &str = include_str!("defaults.json");

// Values used verbatim in commands retain Python's distinction between
// e.g. 300 and 300.0. Arithmetic always uses numeric fields.
#[derive(Deserialize, Default)]
#[serde(default)]
pub struct PathSettings {
    pub speed: String,
    pub travel: String,
    pub temperatures: [String; 3],
    pub origin: [f64; 2],
    pub nozzle: f64,
    pub height: f64,
    pub filament: f64,
    pub multiplier: f64,
    pub retraction: bool,
    pub retraction_distance: String,
    pub unretraction_distance: String,
    pub z_hop: bool,
    pub z_hop_distance: String,
    pub tilt: String,
    pub rot: String,
    pub tilt_offset: f64,
    pub rot_offset: f64,
    pub mode: u8,
    pub single: bool,
    pub x_single: bool,
    pub y_single: bool,
}

impl PathSettings {
    pub fn factors(&self) -> (f64, f64, f64) {
        let h = self.height;
        let den = PI * self.filament.powi(2);
        if self.mode >= 2 {
            (
                4. * ((self.nozzle - h) * h + (h / 2.).powi(2) * PI),
                den,
                1.,
            )
        } else {
            (4. * self.nozzle * h, den, self.multiplier)
        }
    }
}

// Export field locations with the template. Python keeps object identity
// for mutable dictionaries and NumPy scalar overrides.
pub fn binding_schema() -> String {
    let template: serde_json::Value = serde_json::from_str(DEFAULTS).unwrap();
    let mut fields = serde_json::Map::new();
    for (section, values) in template["Print"].as_object().unwrap() {
        for key in values.as_object().unwrap().keys() {
            let name = if section == "origin" {
                format!("{key}_origin")
            } else {
                key.clone()
            };
            fields.insert(name, serde_json::json!([section, key]));
        }
    }
    serde_json::json!({"template":template,"fields":fields}).to_string()
}
