import importlib.util
import io
import tarfile
import tempfile
import unittest
from pathlib import Path
root=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location("unpack",root/"infra/app-factory/unpack-prepared.py")
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

def archive(path,extra=()):
    with tarfile.open(path,"w:gz") as t:
        for name in ("prepared/manifest.json","prepared/review.json","prepared/stage/sbom.spdx.json","prepared/stage/payload/server.js","prepared/stage/licenses/NOTICE"):
            data=b"fixture";m=tarfile.TarInfo(name);m.size=len(data);t.addfile(m,io.BytesIO(data))
        for name,kind,target in extra:
            m=tarfile.TarInfo(name);m.type=kind;m.linkname=target;t.addfile(m)

class UnpackTest(unittest.TestCase):
    def test_regular_and_relative_internal_link(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);archive(p/"test.tar.gz",[("prepared/stage/payload/alias.js",tarfile.SYMTYPE,"server.js")])
            mod.unpack(p/"test.tar.gz",p/"out")
            self.assertEqual((p/"out/stage/payload/alias.js").read_bytes(),b"fixture")
    def test_malicious_paths_and_types(self):
        for entry in [
            ("prepared/../outside",tarfile.REGTYPE,""),
            ("/outside",tarfile.REGTYPE,""),
            ("prepared/stage/payload/bad",tarfile.SYMTYPE,"../../manifest.json"),
            ("prepared/stage/payload/bad",tarfile.SYMTYPE,"/etc/passwd"),
            ("prepared/stage/payload/bad",tarfile.LNKTYPE,"prepared/stage/payload/server.js"),
            ("prepared/stage/payload/server.js",tarfile.REGTYPE,""),
            ("prepared/stage/payload/.env",tarfile.REGTYPE,""),
            ("prepared/unexpected",tarfile.REGTYPE,"")]:
            with self.subTest(entry=entry),tempfile.TemporaryDirectory() as d:
                p=Path(d);archive(p/"test.tar.gz",[entry])
                with self.assertRaises((ValueError,OSError)):mod.unpack(p/"test.tar.gz",p/"out")
                self.assertFalse((p/"outside").exists())
if __name__=="__main__":unittest.main()
