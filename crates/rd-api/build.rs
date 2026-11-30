use std::{
    env, fs, io,
    path::{Path, PathBuf},
};

#[path = "src/coding.rs"]
mod coding;
#[path = "src/pages/routes.rs"]
mod routes;

fn copy_tree(source: &Path, target: &Path) -> io::Result<()> {
    fs::create_dir_all(target)?;
    for file in fs::read_dir(source)? {
        let file = file?;
        let path = target.join(file.file_name());
        if file.file_type()?.is_dir() {
            copy_tree(&file.path(), &path)?;
        } else if file.file_type()?.is_file() {
            fs::copy(file.path(), path)?;
        }
    }
    Ok(())
}

fn files(root: &Path) -> io::Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            paths.extend(files(&entry.path())?);
        } else {
            paths.push(entry.path());
        }
    }
    Ok(paths)
}

fn precompress(paths: &[PathBuf]) -> io::Result<()> {
    for path in paths {
        let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
        if !matches!(
            ext,
            "html"
                | "js"
                | "mjs"
                | "css"
                | "json"
                | "svg"
                | "wasm"
                | "ftl"
                | "txt"
                | "webmanifest"
                | "xml"
        ) {
            continue;
        }
        let bytes = fs::read(path)?;
        if bytes.len() < 256 {
            continue;
        }
        for (ext, compress) in [
            ("gz", coding::gzip as fn(&[u8]) -> _),
            ("br", coding::brotli),
        ] {
            let sidecar = path.with_added_extension(ext);
            if !sidecar.exists() {
                let encoded = compress(&bytes)?;
                if encoded.len() < bytes.len() {
                    fs::write(sidecar, encoded)?;
                }
            }
        }
    }
    Ok(())
}

fn fresh_dir(path: &Path) -> io::Result<()> {
    if path.exists() {
        fs::remove_dir_all(path)?;
    }
    fs::create_dir_all(path)
}

fn main() -> io::Result<()> {
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo sets OUT_DIR"));
    let public = out.join("public");
    fresh_dir(&public)?;
    copy_tree(Path::new("../../web/assets"), &public.join("assets"))?;
    fs::copy("../../web/openapi.json", public.join("openapi.json"))?;
    fs::copy("../../logo.png", public.join("logo.png"))?;
    let mut paths = files(&public)?;
    let mut manifest: Vec<_> = paths
        .iter()
        .filter_map(|p| p.strip_prefix(&public).ok())
        .map(|p| format!("/{}", p.to_string_lossy().replace('\\', "/")))
        .filter(|p| p.starts_with("/assets/app/") && !p.contains("/licenses/"))
        .collect();
    manifest.sort_unstable();
    manifest.extend(routes::LIBRARY_PATHS.iter().map(|s| s.to_string()));
    manifest.push("/".to_owned());
    let offline_shell = public.join("offline-shell.json");
    fs::write(&offline_shell, serde_json::to_vec(&manifest)?)?;
    paths.push(offline_shell);
    precompress(&paths)?;

    let shell = out.join("shell");
    fresh_dir(&shell)?;
    let source = Path::new("../../client/dist-web");
    for path in [
        "src/coding.rs",
        "src/pages/routes.rs",
        "../../logo.png",
        "../../web/openapi.json",
        "../../web/assets",
        "../../client/dist-web",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    if env::var_os("CARGO_FEATURE_WEB_SHELL").is_some() && source.is_dir() {
        copy_tree(source, &shell)?;
        let index = shell.join("index.html");
        let html = fs::read_to_string(&index)?;
        fs::write(
            &index,
            html.replace(
                "</head>",
                "<script defer src=\"/assets/register-offline.js\"></script></head>",
            ),
        )?;
        for ext in ["gz", "br"] {
            let path = index.with_added_extension(ext);
            if path.exists() {
                fs::remove_file(path)?;
            }
        }
        precompress(&files(&shell)?)?;
    }
    Ok(())
}
