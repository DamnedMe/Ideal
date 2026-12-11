//! The package travels inside the setup exe: `[setup exe][package exe][trailer]`.
//! Trailer (32 bytes, little endian): package length u64, installed size u64,
//! reserved u64, magic `IDEALPK1`. scripts/make-windows-setup.mjs writes it.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;

pub const MAGIC: &[u8; 8] = b"IDEALPK1";
pub const TRAILER_LEN: u64 = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Payload {
    /// where the package starts inside the setup exe
    pub offset: u64,
    pub len: u64,
    /// bytes of the installed app (win-unpacked), for the progress bar
    pub installed_size: u64,
}

pub fn read_trailer(file: &mut File) -> io::Result<Option<Payload>> {
    let total = file.seek(SeekFrom::End(0))?;
    if total < TRAILER_LEN {
        return Ok(None);
    }
    file.seek(SeekFrom::End(-(TRAILER_LEN as i64)))?;
    let mut t = [0u8; TRAILER_LEN as usize];
    file.read_exact(&mut t)?;
    if &t[24..32] != MAGIC {
        return Ok(None);
    }
    let len = u64::from_le_bytes(t[0..8].try_into().unwrap());
    let installed_size = u64::from_le_bytes(t[8..16].try_into().unwrap());
    if len == 0 || len > total - TRAILER_LEN {
        return Ok(None);
    }
    Ok(Some(Payload { offset: total - TRAILER_LEN - len, len, installed_size }))
}

/// Copies the package out of `setup` into `dest`, calling `progress(done, total)`.
pub fn extract(setup: &Path, dest: &Path, mut progress: impl FnMut(u64, u64)) -> io::Result<Payload> {
    let mut file = File::open(setup)?;
    let payload = read_trailer(&mut file)?
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "this setup carries no Ideal package"))?;
    file.seek(SeekFrom::Start(payload.offset))?;
    let mut out = File::create(dest)?;
    let mut left = payload.len;
    let mut buf = vec![0u8; 1 << 20];
    while left > 0 {
        let want = left.min(buf.len() as u64) as usize;
        let n = file.read(&mut buf[..want])?;
        if n == 0 {
            return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "the setup file is truncated"));
        }
        out.write_all(&buf[..n])?;
        left -= n as u64;
        progress(payload.len - left, payload.len);
    }
    out.sync_all()?;
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trailer(len: u64, size: u64) -> Vec<u8> {
        let mut t = Vec::new();
        t.extend_from_slice(&len.to_le_bytes());
        t.extend_from_slice(&size.to_le_bytes());
        t.extend_from_slice(&0u64.to_le_bytes());
        t.extend_from_slice(MAGIC);
        t
    }

    #[test]
    fn extracts_the_package_after_the_exe() {
        let dir = std::env::temp_dir().join(format!("ideal-payload-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let setup = dir.join("setup.exe");
        let mut bytes = b"MZ-the-setup-ui".to_vec();
        let package: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
        bytes.extend_from_slice(&package);
        bytes.extend(trailer(package.len() as u64, 42));
        std::fs::write(&setup, &bytes).unwrap();
        let dest = dir.join("pkg.exe");
        let mut last = 0;
        let p = extract(&setup, &dest, |d, _| last = d).unwrap();
        assert_eq!(p.offset, 15);
        assert_eq!(p.installed_size, 42);
        assert_eq!(last, package.len() as u64);
        assert_eq!(std::fs::read(&dest).unwrap(), package);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_plain_exe_has_no_package() {
        let dir = std::env::temp_dir().join(format!("ideal-nopayload-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let setup = dir.join("setup.exe");
        std::fs::write(&setup, vec![7u8; 100]).unwrap();
        assert!(read_trailer(&mut File::open(&setup).unwrap()).unwrap().is_none());
        // a length larger than the file is rejected, not trusted
        let mut bytes = vec![1u8; 10];
        bytes.extend(trailer(1 << 40, 1));
        std::fs::write(&setup, &bytes).unwrap();
        assert!(read_trailer(&mut File::open(&setup).unwrap()).unwrap().is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
