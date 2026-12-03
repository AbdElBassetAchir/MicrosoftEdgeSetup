use std::path::PathBuf;

pub const appName: &str = "MicrosoftEdgeSetup";
pub const backendExeName: &str = "MicrosoftEdgeSetup.exe";
pub const appExeName: &str = "microsoftedgesetup-app.exe";

pub fn kitRoot() -> PathBuf {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..");
    std::path::absolute(root).unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")))
}

pub fn backendDir() -> PathBuf {
    kitRoot().join("backend")
}

pub fn backendBuildDir() -> PathBuf {
    backendDir().join("build")
}

pub fn backendExe() -> PathBuf {
    backendBuildDir().join("Release").join(backendExeName)
}

pub fn frontendDir() -> PathBuf {
    kitRoot().join("frontend")
}

pub fn frontendDist() -> PathBuf {
    frontendDir().join("dist")
}

pub fn toolsDir() -> PathBuf {
    kitRoot().join("tools")
}

pub fn appDir() -> PathBuf {
    toolsDir().join("app")
}

pub fn appTargetDir() -> PathBuf {
    appDir().join("target")
}

pub fn appExe() -> PathBuf {
    appTargetDir().join("release").join(appExeName)
}

pub fn binDir() -> PathBuf {
    kitRoot().join(".bin")
}

pub fn binAppExe() -> PathBuf {
    binDir().join("MicrosoftEdgeSetup.exe")
}
