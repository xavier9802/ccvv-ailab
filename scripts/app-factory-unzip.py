# Only extract the three expected release files, with bounded bytes and no links.
import sys,zipfile,stat
from pathlib import Path
src,dst=map(Path,sys.argv[1:])
limits={'app.npkg':200*1024**2,'app.npkg.sha256':256,'sign-result.json':65536}
with zipfile.ZipFile(src) as z:
 rows=z.infolist()
 if len(rows)!=3 or set(r.filename for r in rows)!=set(limits):raise ValueError('FACTORY_ARTIFACT_FILES')
 for r in rows:
  if r.is_dir() or stat.S_ISLNK(r.external_attr>>16) or r.file_size>limits[r.filename] or r.flag_bits&1:raise ValueError('FACTORY_ARTIFACT_ENTRY')
 dst.mkdir(mode=0o700)
 for r in rows:
  count=0
  with z.open(r) as f,(dst/r.filename).open('xb') as out:
   while True:
    b=f.read(65536)
    if not b:break
    count+=len(b)
    if count>limits[r.filename]:raise ValueError('FACTORY_ARTIFACT_LIMIT')
    out.write(b)
  if count!=r.file_size:raise ValueError('FACTORY_ARTIFACT_SIZE')
