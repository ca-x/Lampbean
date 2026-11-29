"""Localize the OS display names in NSH's staged desktop packages."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
from xml.etree import ElementTree as ET


CHINESE_NAME = "灯豆阅读"
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"


def linux(stage, name, app_id):
    app = stage / name
    desktop = app / f"{app_id}.desktop"
    lines = desktop.read_text(encoding="utf-8").splitlines()
    lines = [line for line in lines if not line.startswith(("Name[zh]=", "Name[zh_CN]="))]
    index = lines.index(f"Name={name}") + 1
    lines[index:index] = [f"Name[zh]={CHINESE_NAME}", f"Name[zh_CN]={CHINESE_NAME}"]
    desktop.write_text("\n".join(lines) + "\n", encoding="utf-8")

    metainfo = app / f"{app_id}.metainfo.xml"
    tree = ET.parse(metainfo)
    component = tree.getroot()
    names = list(component.iterfind("name"))
    default = next(node for node in names if XML_LANG not in node.attrib)
    chinese = next((node for node in names if node.get(XML_LANG) == "zh"), None)
    if chinese is None:
        chinese = ET.Element("name", {XML_LANG: "zh"})
        component.insert(list(component).index(default) + 1, chinese)
    chinese.text = CHINESE_NAME
    ET.indent(tree)
    tree.write(metainfo, encoding="utf-8", xml_declaration=True)

    # The Arch build reads the staged files. The portable release uses the tarball.
    with tempfile.TemporaryDirectory(dir=stage) as work:
        archive = Path(work) / f"{name}.tar.gz"
        with tarfile.open(archive, "w:gz", compresslevel=6) as tar:
            tar.add(app, arcname=name)
        archive.replace(stage / archive.name)


def windows(stage, name):
    script = stage / f"{name}.iss"
    text = script.read_text(encoding="utf-8-sig")
    display = "{code:LampbeanDisplayName}"
    if display not in text:
        # The directory, executable, AppId and shortcut AppUserModelID are stable.
        visible = {
            f"AppName={name}\n": f"AppName={display}\nVersionInfoProductName={name}\nVersionInfoDescription={name} Setup\n",
            f"\nAppVerName={name} ": f"\nAppVerName={display} ",
            f"DefaultGroupName={name}\n": f"DefaultGroupName={display}\n",
            f"UninstallDisplayName={name}\n": f"UninstallDisplayName={display}\n",
            f'Name: "{{autoprograms}}\\{name}"': f'Name: "{{autoprograms}}\\{display}"',
            f'Name: "{{autodesktop}}\\{name}"': f'Name: "{{autodesktop}}\\{display}"',
            f"{{cm:LaunchProgram,{name}}}": f"{{cm:LaunchProgram,{display}}}",
        }
        for original, localized in visible.items():
            if text.count(original) != 1:
                raise ValueError(f"Unexpected NSH installer field in {script.name}: {original.strip()}")
            text = text.replace(original, localized)
        # GetUILanguage returns the user's Windows UI LANGID. Its low 10 bits
        # select Chinese across all regional variants, including zh-Hans/Hant.
        text += f"""
function LampbeanDisplayName(Param: String): String;
begin
  if (GetUILanguage and $03FF) = $0004 then
    Result := '{CHINESE_NAME}'
  else
    Result := '{name}';
end;
"""
        script.write_text(text, encoding="utf-8-sig", newline="\r\n")

    # NSH has already run Inno if installed. Recompile the localized script
    # with the same compiler before that installer is copied into dist.
    if (stage / f"{name}-setup.exe").is_file():
        compiler = shutil.which("ISCC.exe") or shutil.which("iscc")
        if not compiler:
            for variable in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
                if base := os.environ.get(variable):
                    for folder in (Path(base), Path(base) / "Programs"):
                        candidate = folder / "Inno Setup 6" / "ISCC.exe"
                        if candidate.is_file():
                            compiler = str(candidate)
                            break
                if compiler:
                    break
        if not compiler:
            raise RuntimeError("ISCC is required to rebuild the staged Windows installer")
        subprocess.run([compiler, "/Q", f"/O{stage}", str(script)], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=("linux", "windows"))
    parser.add_argument("stage", type=Path)
    args = parser.parse_args()
    manifest = json.loads((Path(__file__).resolve().parents[1] / "nsh.json").read_text(encoding="utf-8"))
    stage = args.stage.resolve()
    if args.platform == "linux":
        linux(stage, manifest["name"], manifest["id"])
    else:
        windows(stage, manifest["name"])


if __name__ == "__main__":
    main()
