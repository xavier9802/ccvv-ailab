import unittest, json, copy
from pathlib import Path
from jsonschema import Draft202012Validator
ROOT=Path(__file__).resolve().parents[2]
SCHEMA=json.loads((ROOT/'schemas/app-manifest.schema.json').read_text())
SAMPLE=json.loads((ROOT/'examples/notes.manifest.json').read_text())
V=Draft202012Validator(SCHEMA)
class ManifestTest(unittest.TestCase):
    def test_schema(self): Draft202012Validator.check_schema(SCHEMA)
    def test_fixture(self): V.validate(SAMPLE)
    def check_bad(self, fn):
        m=copy.deepcopy(SAMPLE); fn(m); self.assertFalse(V.is_valid(m))
    def test_unknown_field(self): self.check_bad(lambda m:m.update(shell='bad'))
    def test_version(self): self.check_bad(lambda m:m.update(manifestVersion='2.0'))
    def test_latest(self): self.check_bad(lambda m:m['artifact'].update(image='registry.example.invalid/notes:latest'))
    def test_path(self): self.check_bad(lambda m:m['entrypoints'].update(frontend='/../admin'))
    def test_ai(self): self.check_bad(lambda m:m['capabilities'].update(ai='required'))
    def test_stateless(self): self.check_bad(lambda m:m['runtime'].update(stateless=False))
    def test_secret_default(self): self.check_bad(lambda m:m['configuration'].update(token={'type':'string','secret':True,'default':'test'}))
    def test_data_delete(self): self.check_bad(lambda m:m['lifecycle'].update(preserveDataOnUninstall=False))
    def test_wrong_type(self): self.check_bad(lambda m:m['configuration']['maxNotes'].update(default='100'))
    def test_bad_id(self): self.check_bad(lambda m:m.update(id='../../app'))
    def test_db_provider(self): self.check_bad(lambda m:m['database'].update(provider='unsupported'))
    def test_db_schema_version(self): self.check_bad(lambda m:m['database'].update(schemaVersion='v1'))
    def test_db_collection_name(self): self.check_bad(lambda m:m['database']['collections'][0].update(name='xavier_cms_notes'))
    def test_db_index_direction(self): self.check_bad(lambda m:m['database']['collections'][0]['indexes'][0]['fields'][0].update(direction=0))
if __name__=='__main__': unittest.main(verbosity=2)
