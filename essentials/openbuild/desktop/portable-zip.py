"""Package the signed contents of Electron's win-unpacked for the launcher."""

import stat
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def add_files(archive: ZipFile, root: Path, folder: Path) -> None:
    for path in sorted(folder.iterdir()):
        info = path.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f"Unexpected link in Windows package: {path}")
        if stat.S_ISDIR(info.st_mode):
            add_files(archive, root, path)
        else:
            # Windows PowerShell's Compress-Archive writes backslashes, which the launcher rejects.
            archive.write(path, path.relative_to(root).as_posix())


if __name__ == "__main__":
    source = Path(sys.argv[1])
    with ZipFile(sys.argv[2], "w", ZIP_DEFLATED, strict_timestamps=False) as package:
        add_files(package, source, source)
