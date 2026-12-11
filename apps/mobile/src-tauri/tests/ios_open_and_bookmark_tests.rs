//! Tests for iOS incoming URL routing (`RunEvent::Opened`) and stale bookmark persistence.

use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use ieumoffice_mobile_lib::handle_opened_urls;
use ieumoffice_mobile_lib::storage::home::{FileRef, FolderStatus, HomeService};
use ieumoffice_mobile_lib::storage::{MobileFileService, persistent_doc_key};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tauri_plugin_ieum_mobile::fs::{HostFileBridge, MockPickedDoc};

struct TestEnv {
    _tmp: tempfile::TempDir,
    bridge: Arc<HostFileBridge>,
    files: Arc<MobileFileService>,
    home: HomeService,
    data: PathBuf,
}

impl TestEnv {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().join("data");
        let cache = tmp.path().join("cache");
        fs::create_dir_all(&cache).unwrap();
        let bridge = Arc::new(HostFileBridge::new());
        bridge.set_cache_dir(&cache);
        let files = Arc::new(MobileFileService::new(data.clone(), bridge.clone()).unwrap());
        let home = HomeService::new(files.clone(), "0.1.0").unwrap();
        Self {
            _tmp: tmp,
            bridge,
            files,
            home,
            data,
        }
    }

    fn restart(&self) -> (Arc<MobileFileService>, HomeService) {
        let files =
            Arc::new(MobileFileService::new(self.data.clone(), self.bridge.clone()).unwrap());
        let home = HomeService::new(files.clone(), "0.1.0").unwrap();
        (files, home)
    }
}

#[test]
fn handle_opened_urls_queues_only_file_urls_for_pending_open_intent() {
    let env = TestEnv::new();
    let sample_path = env._tmp.path().join("보고서.md");
    fs::write(&sample_path, b"# Incoming iOS note\n").unwrap();
    let file_url = url::Url::from_file_path(&sample_path).unwrap();

    let urls = vec![
        url::Url::parse("ieumoffice://oauth/callback?code=abc").unwrap(),
        url::Url::parse("https://ieumoffice.com/updates").unwrap(),
        file_url,
    ];

    let queued = handle_opened_urls(env.bridge.as_ref(), &urls);
    assert_eq!(queued, 1);

    let session = env
        .files
        .consume_pending_open_intent()
        .unwrap()
        .expect("expected queued incoming document session");
    assert_eq!(session.name, "보고서.md");

    let read = env.files.read_file_bytes(&session.session_id).unwrap();
    let decoded = B64.decode(&read.bytes_base64).unwrap();
    assert_eq!(decoded, b"# Incoming iOS note\n");

    assert!(env.files.consume_pending_open_intent().unwrap().is_none());
}

#[test]
fn stale_document_bookmark_refreshes_recent_and_favorite_stores() {
    let env = TestEnv::new();
    let old_uri = "ios-bookmark-stale-v1";
    let fresh_uri = "ios-bookmark-fresh-v2";

    env.bridge.set_next_pick_open(MockPickedDoc {
        uri: old_uri.to_string(),
        name: "memo.md".to_string(),
        bytes: b"# v1".to_vec(),
        writable: true,
        ephemeral: false,
    });
    let opened = env.files.pick_open_file(&[]).unwrap();
    assert_eq!(opened.doc_key, persistent_doc_key(old_uri));

    let recent_rows = env.files.list_recent_docs().unwrap();
    assert_eq!(recent_rows.len(), 1);
    let recent_id = recent_rows[0].id.clone();

    env.home
        .set_favorite(&FileRef::Recent { id: recent_id.clone() }, true)
        .unwrap();
    assert_eq!(env.home.list_favorites().unwrap().len(), 1);

    // Simulate iOS resolving the stale bookmark and minting a fresh one.
    env.bridge.set_refreshed_uri(old_uri, fresh_uri);

    let reopened = env.files.open_recent_doc(&recent_id).unwrap();
    assert_eq!(reopened.doc_key, persistent_doc_key(fresh_uri));

    let recent_after = env.files.list_recent_docs().unwrap();
    assert_eq!(recent_after.len(), 1, "refresh must not duplicate recent rows");
    assert_eq!(recent_after[0].doc_key, persistent_doc_key(fresh_uri));

    let favs_after = env.home.list_favorites().unwrap();
    assert_eq!(favs_after.len(), 1);
    assert_eq!(favs_after[0].doc_key, persistent_doc_key(fresh_uri));

    // After restart, drop the old stale URI so only the persisted fresh bookmark works.
    env.bridge.revoke_uri(old_uri);
    let (restarted_files, restarted_home) = env.restart();
    let restarted_recent_id = restarted_files.list_recent_docs().unwrap()[0].id.clone();
    let session = restarted_files.open_recent_doc(&restarted_recent_id).unwrap();
    assert_eq!(session.doc_key, persistent_doc_key(fresh_uri));
    let bytes = B64
        .decode(&restarted_files.read_file_bytes(&session.session_id).unwrap().bytes_base64)
        .unwrap();
    assert_eq!(bytes, b"# v1");

    let fav_session = restarted_home
        .open_favorite(&persistent_doc_key(fresh_uri))
        .unwrap();
    assert_eq!(fav_session.doc_key, persistent_doc_key(fresh_uri));
}

#[test]
fn stale_folder_bookmark_refreshes_folder_and_tree_document_entries() {
    let env = TestEnv::new();
    let old_folder = "ios-folder-bm-v1";
    let fresh_folder = "ios-folder-bm-v2";
    let old_child_uri = format!("ieum-tree:{old_folder}#notes.md");
    let fresh_child_uri = format!("ieum-tree:{fresh_folder}#notes.md");

    env.bridge.add_tree(old_folder, "Work");
    env.bridge.set_next_pick_folder(old_folder);
    let linked = env.home.link_folder(None).unwrap();
    assert_eq!(linked.status, FolderStatus::Ok);

    // Register a child under the iOS ieum-tree token format.
    env.bridge.set_next_pick_open(MockPickedDoc {
        uri: old_child_uri.clone(),
        name: "notes.md".to_string(),
        bytes: b"# folder note".to_vec(),
        writable: true,
        ephemeral: false,
    });
    // Also place it in the tree so open_persistent_uri succeeds for both old and fresh tokens.
    env.bridge.register_tree_token_file(&old_child_uri, "notes.md", b"# folder note");
    env.bridge.register_tree_token_file(&fresh_child_uri, "notes.md", b"# folder note");

    // Seed a recent and favorite entry associated with the linked folder.
    let session = env
        .files
        .open_document_uri_for_test(&old_child_uri, Some(&linked.id))
        .unwrap();
    assert_eq!(session.doc_key, persistent_doc_key(&old_child_uri));
    let recent_id = env.files.list_recent_docs().unwrap()[0].id.clone();
    env.home
        .set_favorite(&FileRef::Recent { id: recent_id.clone() }, true)
        .unwrap();

    // Simulate iOS refreshing the stale folder bookmark.
    env.bridge.add_tree(fresh_folder, "Work");
    env.bridge.set_next_pick_folder(fresh_folder);
    let _ = env.bridge.grant_tree_for_test(fresh_folder);
    env.bridge.set_refreshed_folder_uri(old_folder, fresh_folder);

    // Listing folders checks grants and must persist the refreshed folder bookmark + child tokens.
    let folders = env.home.list_folders().unwrap();
    assert_eq!(folders.len(), 1);
    assert_eq!(folders[0].id, linked.id);
    assert_eq!(folders[0].status, FolderStatus::Ok);

    let recent_after = env.files.list_recent_docs().unwrap();
    assert_eq!(recent_after[0].doc_key, persistent_doc_key(&fresh_child_uri));
    let favs_after = env.home.list_favorites().unwrap();
    assert_eq!(favs_after[0].doc_key, persistent_doc_key(&fresh_child_uri));

    // After restart, revoke the old folder bookmark; only the persisted fresh bookmark remains valid.
    env.bridge.revoke_tree(old_folder);
    let (restarted_files, restarted_home) = env.restart();
    let restarted_folders = restarted_home.list_folders().unwrap();
    assert_eq!(restarted_folders[0].status, FolderStatus::Ok);

    let restarted_recent_id = restarted_files.list_recent_docs().unwrap()[0].id.clone();
    let reopened = restarted_files.open_recent_doc(&restarted_recent_id).unwrap();
    assert_eq!(reopened.doc_key, persistent_doc_key(&fresh_child_uri));
    let bytes = B64
        .decode(&restarted_files.read_file_bytes(&reopened.session_id).unwrap().bytes_base64)
        .unwrap();
    assert_eq!(bytes, b"# folder note");
}
