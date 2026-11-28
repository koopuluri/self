import importlib.util
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('publish', Path(__file__).with_name('publish.py'))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        subprocess.run(['git', 'init', '-q', '-b', 'main', self.temp.name], check=True)
        (self.root / '<3/stream/assets').mkdir(parents=True)
        (self.root / '<3/artifacts/personal-site').mkdir(parents=True)
        (self.root / '.gitignore').write_text('.ghost/\n<3/stream/assets/*\n!<3/stream/assets/manifest.json\n')
        self.config = {'assets': {'enabled': False, 'billing_policy': 'require_provider_hard_cap'},
                       'site': {'inputs': ['<3/artifacts/personal-site/**']}}
        p.write_json(self.root / 'ghost.publish.json', self.config)
        (self.root / '<3/artifacts/personal-site/index.js').write_text('hello')

    def tearDown(self):
        self.temp.cleanup()

    def prepare(self):
        with patch('builtins.print'):
            p.prepare(self.root, 'bring ghost together')
        return p.read_json(self.root / '.ghost/publish-plan.json')

    def test_lens_taste_media_archived_only_after_save(self):
        folder = self.root / '<3/stream/taste/capture/audio'
        folder.mkdir(parents=True)
        (folder / 'note.m4a').write_bytes(b'audio')
        (folder.parent / 'screenshot.png').write_bytes(b'image')
        (folder.parent / 'artifact.md').write_text('text record')
        draft = self.root / '<3/stream/taste/.draft-example'
        draft.mkdir()
        (draft / 'screenshot.png').write_bytes(b'unsaved')
        files = p.assets(self.root)['files']
        self.assertIn('<3/stream/taste/capture/audio/note.m4a', files)
        self.assertIn('<3/stream/taste/capture/screenshot.png', files)
        self.assertNotIn('<3/stream/taste/capture/artifact.md', files)
        self.assertNotIn('<3/stream/taste/.draft-example/screenshot.png', files)

    def test_snapshot_cleanup_keeps_source_files_and_removes_temporary_index(self):
        previous = os.getcwd()
        try:
            os.chdir(self.root)
            files = {f: f.read_bytes() for f in self.root.rglob('*') if f.is_file() and '.git' not in f.parts}
            p.snapshot(self.root)
            self.assertEqual({f: f.read_bytes() for f in files}, files)
            self.assertFalse(list((self.root / '.ghost').glob('index-*')))
        finally:
            os.chdir(previous)

    def test_publication_blocks_x_token_in_saved_chat_without_printing_it(self):
        token = 'A' * 21 + 'example12%3D' + 'abc012345' * 5
        (self.root / 'chat.md').write_text('browser output ' + token)
        with self.assertRaisesRegex(RuntimeError, 'chat.md') as failure:
            self.prepare()
        self.assertNotIn(token, str(failure.exception))

    def test_approval_is_bound_to_exact_source(self):
        plan = self.prepare()
        p.validate(self.root, plan)
        (self.root / '<3/artifacts/personal-site/index.js').write_text('changed')
        with self.assertRaisesRegex(RuntimeError, 'files changed'):
            p.validate(self.root, plan)

    def test_media_changes_invalidate_approval(self):
        image = self.root / '<3/stream/assets/image.png'
        image.write_bytes(b'first')
        plan = self.prepare()
        image.write_bytes(b'second')
        with self.assertRaisesRegex(RuntimeError, 'media changed'):
            p.validate(self.root, plan)

    def test_unrelated_records_do_not_deploy_site(self):
        first = self.prepare()
        (self.root / 'note.md').write_text('new note')
        second = self.prepare()
        self.assertNotEqual(first['tree'], second['tree'])
        self.assertEqual(first['site_fingerprint'], second['site_fingerprint'])

    def test_declared_essay_inputs_trigger_deployment(self):
        self.config['site']['inputs'].append('<3/artifacts/essay.md')
        p.write_json(self.root / 'ghost.publish.json', self.config)
        first = self.prepare()
        (self.root / '<3/artifacts/essay.md').write_text('essay')
        second = self.prepare()
        self.assertNotEqual(first['site_fingerprint'], second['site_fingerprint'])

    def test_prepare_does_not_commit_or_change_index(self):
        (self.root / 'note.md').write_text('staged note')
        p.git('add', 'note.md', cwd=self.root)
        before = p.git('write-tree', cwd=self.root)
        self.prepare()
        self.assertEqual(before, p.git('write-tree', cwd=self.root))
        self.assertIsNone(p.head(self.root))

    def test_private_media_is_not_in_git_tree(self):
        (self.root / '<3/stream/assets/image.png').write_bytes(b'private')
        plan = self.prepare()
        listing = p.git('ls-tree', '-r', '--name-only', plan['tree'], cwd=self.root)
        self.assertIn('<3/stream/assets/manifest.json', listing)
        self.assertNotIn('<3/stream/assets/image.png', listing)

    def test_missing_local_asset_keeps_restore_record(self):
        f = self.root / '<3/stream/assets/photo.png'
        f.write_bytes(b'image')
        first = p.assets(self.root)
        p.write_json(self.root / '<3/stream/assets/manifest.json', first)
        f.unlink()
        self.assertEqual(first, p.assets(self.root))

    def test_asset_symlink_cannot_escape_ghost(self):
        (self.root / '<3/stream/assets/link').symlink_to('/etc/hosts')
        with self.assertRaisesRegex(RuntimeError, 'unsafe path'):
            p.assets(self.root)

    def test_disabled_storage_blocks_publication_before_provider_calls(self):
        plan = self.prepare()
        with patch.object(p, 'Storage') as storage, patch.object(p, 'ensure_remote') as remote:
            with self.assertRaisesRegex(RuntimeError, 'R2 is disabled'):
                p.publish(self.root, plan['id'])
            storage.assert_not_called()
            remote.assert_not_called()
        self.assertIsNone(p.head(self.root))

    def test_wrong_approval_does_nothing(self):
        self.prepare()
        with self.assertRaisesRegex(RuntimeError, 'exact prepared plan'):
            p.publish(self.root, 'different')
        self.assertIsNone(p.head(self.root))

    def test_git_only_preserves_tracked_assets_without_reading_or_updating_media(self):
        p.git('config', 'user.name', 'Test', cwd=self.root)
        p.git('config', 'user.email', 'test@example.com', cwd=self.root)
        manifest = self.root / '<3/stream/assets/manifest.json'
        manifest.write_text('{"original": true}\n')
        p.git('add', '.', cwd=self.root)
        p.git('commit', '-qm', 'initial', cwd=self.root)
        manifest.write_text('{"local": true}\n')
        (self.root / '<3/stream/assets/new.png').write_bytes(b'local media')
        with patch.object(p, 'assets', side_effect=AssertionError('media must not be scanned')), patch('builtins.print'):
            p.prepare(self.root, 'move laptops', git_only=True)
            plan = p.read_json(self.root / '.ghost/publish-plan.json')
            p.validate(self.root, plan)
            (self.root / '<3/stream/assets/new.png').write_bytes(b'changed media')
            p.validate(self.root, plan)
        self.assertIsNone(plan['assets'])
        self.assertEqual(p.git('show', plan['tree'] + ':<3/stream/assets/manifest.json', cwd=self.root), '{"original": true}')
        self.assertEqual(manifest.read_text(), '{"local": true}\n')
        (self.root / 'note.md').write_text('new source')
        with self.assertRaisesRegex(RuntimeError, 'files changed'):
            p.validate(self.root, plan)

    def test_git_only_publishes_to_local_remote_without_storage_or_deployment(self):
        p.git('config', 'user.name', 'Test', cwd=self.root)
        p.git('config', 'user.email', 'test@example.com', cwd=self.root)
        self.config['git'] = {'remote': 'origin', 'branch': 'main'}
        self.config['site']['directory'] = '<3/artifacts/personal-site'
        p.write_json(self.root / 'ghost.publish.json', self.config)
        real_run = p.run
        def local_run(*args, **kw):
            if args[:2] == ('gh', 'auth'):
                return subprocess.CompletedProcess(args, 0, b'', b'')
            self.assertNotIn(args[0], {'vercel', 'npm'})
            return real_run(*args, **kw)
        with tempfile.TemporaryDirectory() as remote:
            p.git('init', '--bare', remote, cwd=self.root)
            p.git('remote', 'add', 'origin', remote, cwd=self.root)
            with patch('builtins.print'), patch.object(p, 'Storage') as storage, patch.object(p, 'ensure_remote'), patch.object(p, 'run', side_effect=local_run):
                p.prepare(self.root, 'move laptops', git_only=True)
                plan = p.read_json(self.root / '.ghost/publish-plan.json')
                p.publish(self.root, plan['id'])
                storage.assert_not_called()
            self.assertEqual(p.git('rev-parse', 'main', cwd=remote), p.head(self.root))
            receipt = p.read_json(self.root / '.ghost' / ('release-' + plan['id'] + '.json'))
            self.assertEqual(receipt['assets_uploaded'], 0)
            self.assertEqual(receipt['site_status'], 'unchanged; git-only publication')

    def test_hard_cap_requirement_cannot_be_silently_downgraded(self):
        with self.assertRaisesRegex(RuntimeError, 'no verified'):
            p.require_storage({'enabled': True, 'billing_policy': 'require_provider_hard_cap'})

    def test_credentials_are_detected_without_disclosing_value(self):
        f = self.root / 'unsafe.txt'
        token = 'gh' + 'p_' + 'x' * 36
        f.write_text(token)
        with self.assertRaises(RuntimeError) as error:
            p.scan([f])
        self.assertNotIn(token, str(error.exception))

    def test_public_domains_block_storage(self):
        s = object.__new__(p.Storage)
        s.api = Mock(return_value={'enabled': True})
        with self.assertRaisesRegex(RuntimeError, 'public access'):
            s.verify_private()
        s.api = Mock(side_effect=[{'enabled': False}, {'domains': [{'domain': 'example.com'}]}])
        with self.assertRaisesRegex(RuntimeError, 'no custom domains'):
            s.verify_private()

    def test_duplicate_assets_upload_once(self):
        for name in ['a.png', 'b.png']:
            (self.root / '<3/stream/assets' / name).write_bytes(b'same image')
        manifest = p.assets(self.root)
        item = next(iter(manifest['files'].values()))
        s = object.__new__(p.Storage)
        s.config = {'max_upload_bytes': 100, 'max_archive_bytes': 100, 'max_objects': 100}
        s.inventory = Mock(return_value={})
        s.call = Mock(side_effect=[{}, {'ContentLength': item['bytes'], 'Metadata': {'sha256': item['sha256']}}])
        self.assertEqual(s.upload(self.root, manifest), 1)
        self.assertEqual(s.call.call_count, 2)

    def test_storage_limit_stops_before_upload(self):
        (self.root / '<3/stream/assets/a.png').write_bytes(b'large')
        s = object.__new__(p.Storage)
        s.config = {'max_upload_bytes': 1, 'max_archive_bytes': 100, 'max_objects': 100}
        s.inventory = Mock(return_value={})
        s.call = Mock()
        with self.assertRaisesRegex(RuntimeError, 'budget exceeded'):
            s.upload(self.root, p.assets(self.root))
        s.call.assert_not_called()

    def test_moved_asset_uploads_from_current_path_and_retains_history(self):
        original = self.root / 'clip.mov'
        original.write_bytes(b'original video')
        before = p.assets(self.root)
        p.write_json(self.root / '<3/stream/assets/manifest.json', before)
        original.rename(self.root / '<3/stream/assets/clip.mov')
        manifest = p.assets(self.root)
        self.assertIn('clip.mov', manifest['files'])
        self.assertEqual(manifest['files']['clip.mov'], manifest['files']['<3/stream/assets/clip.mov'])
        # Reproduce a historical path sorting before its current location.
        manifest['files'] = {name: manifest['files'][name]
                             for name in ['clip.mov', '<3/stream/assets/clip.mov']}
        item = manifest['files']['clip.mov']
        s = object.__new__(p.Storage)
        s.config = {'max_upload_bytes': 100, 'max_archive_bytes': 100, 'max_objects': 100}
        s.inventory = Mock(return_value={})
        s.call = Mock(side_effect=[{}, {'ContentLength': item['bytes'], 'Metadata': {'sha256': item['sha256']}}])
        self.assertEqual(s.upload(self.root, manifest), 1)
        self.assertEqual(s.call.call_args_list[0].kwargs['Body'].name,
                         str(self.root / '<3/stream/assets/clip.mov'))
        self.assertIn('clip.mov', manifest['files'])


if __name__ == '__main__':
    unittest.main()
