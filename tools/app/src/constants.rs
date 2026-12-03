use std::time::Duration;

pub const createNoWindow: u32 = 0x0800_0000;
pub const backendMarker: &str = "dashboard-url: ";
pub const backendProcessName: &str = "MicrosoftEdgeSetup.exe";
pub const defaultBackendUrl: &str = "http://127.0.0.1:8787";
pub const firstPort: u16 = 8787;
pub const lastPort: u16 = 8798;
pub const spawnTimeout: Duration = Duration::from_secs(20);
pub const probeTimeout: Duration = Duration::from_millis(250);
pub const enableAppLog: bool = cfg!(debug_assertions);
