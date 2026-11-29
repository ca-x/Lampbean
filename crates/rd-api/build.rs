use std::{env, fs, io, path::Path};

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
fn main() -> io::Result<()> {
    let target =
        std::path::PathBuf::from(env::var_os("OUT_DIR").expect("Cargo sets OUT_DIR")).join("shell");
    if target.exists() {
        fs::remove_dir_all(&target)?;
    }
    fs::create_dir_all(&target)?;
    let source = Path::new("../../client/dist-web");
    println!("cargo:rerun-if-changed={}", source.display());
    println!("cargo:rerun-if-changed=../../web/assets");
    if env::var_os("CARGO_FEATURE_WEB_SHELL").is_some() && source.is_dir() {
        copy_tree(source, &target)?;
        let index = target.join("index.html");
        let html = fs::read_to_string(&index)?;
        fs::write(
            index,
            html.replace(
                "</head>",
                "<script defer src=\"/assets/register-offline.js\"></script></head>",
            ),
        )?;
        for compressed in ["index.html.br", "index.html.gz"] {
            let path = target.join(compressed);
            if path.exists() {
                fs::remove_file(path)?;
            }
        }
    }
    Ok(())
}
