use crate::core::{load_list, load_recent, remember, remember_up_to, save_recent};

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

#[test]
fn opened_items_keep_a_longer_list_on_the_device() {
    let mut opened = Vec::new();
    for n in 0..600 {
        remember_up_to(&mut opened, n, 500);
    }
    assert_eq!((opened.len(), opened[0], opened[499]), (500, 599, 100));

    let dir = std::env::temp_dir().join(format!("vault-opened-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("vault-example.opened.json");
    let rows: Vec<(String, String, String)> = (0..12).map(|n| ("t".into(), "v".into(), format!("i{n}"))).collect();
    save_recent(&path, &rows).unwrap();
    assert_eq!(load_list(&path, 500).len(), 12);
    assert_eq!(load_list(&path, 3).len(), 3);
    std::fs::remove_dir_all(&dir).unwrap();
}
