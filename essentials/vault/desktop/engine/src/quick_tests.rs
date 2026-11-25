use crate::core::{load_recent, remember, save_recent};

#[test]
fn recent_items_put_the_last_used_first_once_and_keep_ten() {
    let mut recent = Vec::new();
    for n in 0..12 {
        remember(&mut recent, n);
    }
    remember(&mut recent, 5);
    assert_eq!(recent, vec![5, 11, 10, 9, 8, 7, 6, 4, 3, 2]);
}

#[test]
fn recent_items_survive_a_restart_and_a_missing_or_broken_file_means_none() {
    let dir = std::env::temp_dir().join(format!("vault-recent-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("vault-example.recent.json");
    assert!(load_recent(&path).is_empty());

    let recent: Vec<(String, String, String)> = (0..12).map(|n| ("t".into(), "v".into(), format!("i{n}"))).collect();
    save_recent(&path, &recent).unwrap();
    let loaded = load_recent(&path);
    assert_eq!(loaded.len(), 10);
    assert_eq!(loaded[0], ("t".into(), "v".into(), "i0".into()));

    std::fs::write(&path, "not json").unwrap();
    assert!(load_recent(&path).is_empty());
    std::fs::remove_dir_all(&dir).unwrap();
}
