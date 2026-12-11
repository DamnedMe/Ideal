// Builds the setup page: the font and the logo go into the HTML as data URIs, so the
// window needs nothing from the network or the disk. On Windows it also embeds the
// icon and the manifest (DPI awareness, common controls v6, asInvoker).
use std::{env, fs, path::Path};

fn base64(bytes: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        out.push(A[(n >> 18 & 63) as usize] as char);
        out.push(A[(n >> 12 & 63) as usize] as char);
        out.push(if chunk.len() > 1 { A[(n >> 6 & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { A[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let html = fs::read_to_string(root.join("ui/index.html")).expect("ui/index.html");
    let font = fs::read(root.join("ui/nunito-latin.woff2")).expect("ui/nunito-latin.woff2");
    let logo = fs::read(root.join("../../resources/icons/64x64.png")).expect("resources/icons/64x64.png");
    let html = html.replace("__NUNITO__", &base64(&font)).replace("__LOGO__", &base64(&logo));
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("index.html");
    fs::write(out, html).unwrap();

    println!("cargo:rerun-if-changed=ui");
    println!("cargo:rerun-if-changed=setup.rc");
    println!("cargo:rerun-if-changed=setup.manifest");
    println!("cargo:rerun-if-env-changed=IDEAL_VERSION");
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        embed_resource::compile("setup.rc", embed_resource::NONE).manifest_required().unwrap();
    }
}
