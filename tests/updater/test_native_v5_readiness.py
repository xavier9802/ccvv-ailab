import importlib.util, unittest
from pathlib import Path
p=Path(__file__).resolve().parents[2]/"infra/selfhost/scripts/native-v5-readiness.py"
spec=importlib.util.spec_from_file_location("native_v5_readiness",p)
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
class NativeReadiness(unittest.TestCase):
 def test_identity_and_idle(self):
  core="ghcr.io/test/core@sha256:"+"a"*64
  worker="ghcr.io/test/worker@sha256:"+"b"*64
  policy={"runtimes":{"ailab-node22-v1":"ghcr.io/test/runtime@sha256:"+"c"*64},"keys":[{"id":"test"}]}
  state={"version":"0.5.0","sequence":6,"highest":6,"coreImage":core}
  args=(state,{},policy,"0.5.0",core,worker,core,worker)
  self.assertTrue(all(mod.validate_state(*args).values()))
  self.assertFalse(mod.validate_state(state,{"installerJob":{"status":"AWAITING_CONFIG"}},*args[2:])["installer_idle"])
  self.assertFalse(mod.validate_state(*args[:-1],"")["worker_digest"])
  self.assertFalse(mod.validate_state(dict(state,highest=5),*args[1:])["sequence_monotonic"])
if __name__=="__main__":unittest.main()
