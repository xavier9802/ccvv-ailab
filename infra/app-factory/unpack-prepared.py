#!/usr/bin/env python3
"""Extract only a Native Builder prepared bundle on a fresh trusted signer runner.
No archive extraction helpers that follow symlinks or apply ownership/modes.
"""
import os
import posixpath
import re
import sys
import tarfile
from pathlib import Path

LIMIT=390*1024**2
MAX_FILE=96*1024**2
MAX_COMPRESSED=205*1024**2
PORTABLE=re.compile(r"[A-Za-z0-9@_.+()\[\]~$ -]+")
def fail():
    raise ValueError("FACTORY_PREPARED_ARCHIVE_INVALID")
def unpack(archive,dest):
    archive=Path(archive);dest=Path(dest)
    if archive.is_symlink() or not archive.is_file() or archive.stat().st_size>MAX_COMPRESSED or dest.exists() or dest.is_symlink():
        fail()
    dest.mkdir(mode=0o700)
    seen={};links=[];total=0;files=0
    with tarfile.open(archive,"r|gz") as t:
        for m in t:
            name=m.name.rstrip("/")
            parts=name.split("/")
            if len(name)>600 or not parts or parts[0]!="prepared" or any(p in ("",".","..") or not PORTABLE.fullmatch(p) or p==".env" or p.startswith(".env.") for p in parts):
                fail()
            if name in seen or len(seen)>=24000 or not (m.isdir() or m.isreg() or m.issym()):
                fail()
            if len(parts)==1 and not m.isdir():fail()
            if len(parts)>1 and parts[1] not in ("stage","manifest.json","review.json"):fail()
            if len(parts)>1 and parts[1] in ("manifest.json","review.json") and (len(parts)!=2 or not m.isreg() or m.size>65536):fail()
            if len(parts)==2 and parts[1]=="stage" and not m.isdir():fail()
            if len(parts)>2 and parts[1]=="stage" and parts[2] not in ("payload","licenses","sbom.spdx.json"):fail()
            if len(parts)>2 and parts[2]=="sbom.spdx.json" and (len(parts)!=3 or not m.isreg()):fail()
            for i in range(1,len(parts)):
                if seen.get("/".join(parts[:i])) not in (None,"dir"):fail()
            if not m.isdir() and any(p.startswith(name+"/") for p in seen):fail()
            p=dest.joinpath(*parts[1:])
            if m.isdir():
                p.mkdir(parents=True,exist_ok=True);seen[name]="dir";continue
            files+=1
            if files>12010:fail()
            p.parent.mkdir(parents=True,exist_ok=True)
            if m.issym():
                target=m.linkname
                normalized=posixpath.normpath(posixpath.join(posixpath.dirname(name),target))
                if not name.startswith("prepared/stage/payload/") or not target or target.startswith("/") or len(target)>512 or not normalized.startswith("prepared/stage/payload/") or normalized==name or any(x.startswith(".env") for x in target.split("/")):fail()
                links.append((p,target));seen[name]="link";continue
            if m.size<0 or m.size>MAX_FILE:fail()
            total+=m.size
            if total>LIMIT:fail()
            src=t.extractfile(m)
            if src is None:fail()
            with p.open("xb") as out:
                remaining=m.size
                while remaining:
                    data=src.read(min(remaining,1024*1024))
                    if not data:fail()
                    out.write(data);remaining-=len(data)
            seen[name]="file"
    for p,target in links:
        p.symlink_to(target)
    payload=(dest/"stage/payload").resolve(strict=True)
    for p,_ in links:
        target=p.resolve(strict=True)
        if not target.is_relative_to(payload) or target==payload or p.is_relative_to(target):fail()
    for name in ("manifest.json","review.json","stage/sbom.spdx.json"):
        if not (dest/name).is_file():fail()
if __name__=="__main__":
    if len(sys.argv)!=3:raise SystemExit("usage: unpack-prepared.py ARCHIVE NEW_DEST")
    unpack(sys.argv[1],sys.argv[2])
