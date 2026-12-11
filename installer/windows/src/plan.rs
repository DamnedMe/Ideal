//! Pure logic, tested on any OS: what the setup was asked to do, and the exact
//! command lines it gives the NSIS package and uninstaller.

use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mode {
    Install,
    /// started by the NSIS uninstaller (Settings › Apps), with the install folder
    Uninstall { dir: Option<PathBuf> },
    /// started by the package during a silent auto-update: shows progress until `pid` exits
    Update { pid: u32, version: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Args {
    pub mode: Mode,
    /// no window: for scripts and CI (`--silent`)
    pub silent: bool,
    pub dir: Option<PathBuf>,
    pub desktop: bool,
    pub menu: bool,
    pub md: bool,
    pub wipe: bool,
}

pub fn parse_args<I: IntoIterator<Item = String>>(args: I) -> Args {
    let mut a = Args { mode: Mode::Install, silent: false, dir: None, desktop: true, menu: true, md: true, wipe: false };
    let mut uninstall = false;
    let mut update_pid: Option<u32> = None;
    let mut version = String::new();
    let mut it = args.into_iter();
    fn value(inline: &Option<String>, it: &mut impl Iterator<Item = String>) -> Option<String> {
        inline.clone().or_else(|| it.next())
    }
    while let Some(arg) = it.next() {
        let (key, inline) = match arg.split_once('=') {
            Some((k, v)) if k.starts_with("--") => (k.to_string(), Some(v.to_string())),
            _ => (arg.clone(), None),
        };
        match key.as_str() {
            "--uninstall" => uninstall = true,
            "--update" => update_pid = Some(0),
            "--pid" => update_pid = value(&inline, &mut it).and_then(|v| v.parse().ok()),
            "--version" => version = value(&inline, &mut it).unwrap_or_default(),
            "--dir" => a.dir = value(&inline, &mut it).filter(|v| !v.is_empty()).map(PathBuf::from),
            "--silent" | "/S" => a.silent = true,
            "--no-desktop-shortcut" => a.desktop = false,
            "--no-context-menu" => a.menu = false,
            "--no-md" => a.md = false,
            "--wipe" => a.wipe = true,
            _ => {}
        }
    }
    a.mode = if uninstall {
        Mode::Uninstall { dir: a.dir.clone() }
    } else if let Some(pid) = update_pid {
        Mode::Update { pid, version }
    } else {
        Mode::Install
    };
    a
}

/// Options picked in the window (or on the command line) for an install.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallChoice {
    pub dir: PathBuf,
    pub desktop: bool,
    pub menu: bool,
    pub md: bool,
    /// an existing installation for all users: the package elevates by itself
    pub per_machine: bool,
}

/// Parameters for the electron-builder NSIS package. `/D=` must be last and
/// unquoted (NSIS reads the rest of the line as the folder, spaces included).
pub fn package_args(c: &InstallChoice) -> String {
    let mut s = String::from("/S");
    if !c.per_machine {
        s.push_str(" /currentuser");
    }
    s.push_str(if c.menu { " --ideal-menu=1" } else { " --ideal-menu=0" });
    s.push_str(if c.md { " --ideal-md=1" } else { " --ideal-md=0" });
    if !c.desktop {
        s.push_str(" --no-desktop-shortcut");
    }
    s.push_str(" /D=");
    s.push_str(&c.dir.to_string_lossy());
    s
}

/// A folder picked with Browse: installing straight into e.g. `D:\Apps` would mix
/// Ideal's files with others, and the uninstaller removes the whole folder.
pub fn install_dir_for_pick(picked: &Path) -> PathBuf {
    let name = picked.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    if name == "ideal" {
        picked.to_path_buf()
    } else {
        picked.join("Ideal")
    }
}

/// Splits a registry UninstallString (`"C:\…\Uninstall Ideal.exe" /currentuser`)
/// into the exe and its arguments.
pub fn split_command(cmd: &str) -> Option<(PathBuf, String)> {
    let cmd = cmd.trim();
    if let Some(rest) = cmd.strip_prefix('"') {
        let end = rest.find('"')?;
        let exe = &rest[..end];
        Some((PathBuf::from(exe), rest[end + 1..].trim().to_string()))
    } else {
        let lower = cmd.to_ascii_lowercase();
        let end = lower.find(".exe").map(|i| i + 4)?;
        Some((PathBuf::from(&cmd[..end]), cmd[end..].trim().to_string()))
    }
}

/// Parameters for a silent uninstall that waits: with `_?=` NSIS runs in place
/// instead of copying itself to %TEMP% and returning at once. `_?=` must be last.
pub fn uninstall_args(registry_args: &str, dir: &Path) -> String {
    let mut s = registry_args.trim().to_string();
    if !s.is_empty() {
        s.push(' ');
    }
    s.push_str("/S _?=");
    s.push_str(&dir.to_string_lossy());
    s
}

/// The progress bar while the package copies files: extraction is the first 8%,
/// copying up to 92%, the rest is shortcuts and registry. Never goes backwards.
pub fn install_percent(installed: u64, expected: u64, previous: f64) -> f64 {
    let ratio = if expected == 0 { 0.0 } else { (installed as f64 / expected as f64).min(1.0) };
    (8.0 + ratio * 84.0).max(previous).min(92.0)
}

/// For an update the package gives no signal: ease towards 90% over ~20 s.
pub fn update_percent(elapsed_secs: f64) -> f64 {
    5.0 + 85.0 * (1.0 - (-elapsed_secs / 10.0).exp())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(s: &[&str]) -> Args {
        parse_args(s.iter().map(|x| x.to_string()))
    }

    #[test]
    fn modes() {
        assert_eq!(args(&[]).mode, Mode::Install);
        assert_eq!(args(&["--uninstall", "--dir", "C:\\Users\\a\\AppData\\Local\\Programs\\ideal"]).mode,
            Mode::Uninstall { dir: Some(PathBuf::from("C:\\Users\\a\\AppData\\Local\\Programs\\ideal")) });
        assert_eq!(args(&["--update", "--pid", "4242", "--version", "1.0.1"]).mode,
            Mode::Update { pid: 4242, version: "1.0.1".into() });
        assert_eq!(args(&["--update", "--pid=7", "--version=1.0.2"]).mode, Mode::Update { pid: 7, version: "1.0.2".into() });
        let a = args(&["--silent", "--dir=D:\\Tools\\Ideal", "--no-desktop-shortcut", "--no-md"]);
        assert!(a.silent && !a.desktop && !a.md && a.menu);
        assert_eq!(a.dir, Some(PathBuf::from("D:\\Tools\\Ideal")));
    }

    #[test]
    fn package_command_line() {
        let c = InstallChoice { dir: PathBuf::from("C:\\Program Files\\My Apps\\Ideal"), desktop: false, menu: true, md: false, per_machine: false };
        assert_eq!(package_args(&c), "/S /currentuser --ideal-menu=1 --ideal-md=0 --no-desktop-shortcut /D=C:\\Program Files\\My Apps\\Ideal");
        let c = InstallChoice { per_machine: true, desktop: true, md: true, ..c };
        assert_eq!(package_args(&c), "/S --ideal-menu=1 --ideal-md=1 /D=C:\\Program Files\\My Apps\\Ideal");
    }

    #[test]
    fn picked_folder_gets_its_own_subfolder() {
        let apps = PathBuf::from("Apps");
        assert_eq!(install_dir_for_pick(&apps), apps.join("Ideal"));
        assert_eq!(install_dir_for_pick(&apps.join("Ideal")), apps.join("Ideal"));
        assert_eq!(install_dir_for_pick(&apps.join("ideal")), apps.join("ideal"));
    }

    #[test]
    fn uninstall_command() {
        let (exe, rest) = split_command("\"C:\\Users\\a b\\AppData\\Local\\Programs\\ideal\\Uninstall Ideal.exe\" /currentuser").unwrap();
        assert_eq!(exe, PathBuf::from("C:\\Users\\a b\\AppData\\Local\\Programs\\ideal\\Uninstall Ideal.exe"));
        assert_eq!(rest, "/currentuser");
        assert_eq!(uninstall_args(&rest, Path::new("C:\\x y\\ideal")), "/currentuser /S _?=C:\\x y\\ideal");
        let (exe, rest) = split_command("C:\\ideal\\Uninstall.exe /allusers").unwrap();
        assert_eq!(exe, PathBuf::from("C:\\ideal\\Uninstall.exe"));
        assert_eq!(rest, "/allusers");
        assert_eq!(uninstall_args("", Path::new("C:\\i")), "/S _?=C:\\i");
        assert!(split_command("\"unterminated").is_none());
    }

    #[test]
    fn progress() {
        assert_eq!(install_percent(0, 100, 0.0), 8.0);
        assert_eq!(install_percent(50, 100, 0.0), 50.0);
        assert_eq!(install_percent(500, 100, 0.0), 92.0);
        // the old version being removed shrinks the folder: the bar holds
        assert_eq!(install_percent(10, 100, 60.0), 60.0);
        assert!(update_percent(0.0) >= 5.0 && update_percent(600.0) <= 90.0);
    }
}
