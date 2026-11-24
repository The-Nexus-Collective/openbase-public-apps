use crate::core::remember;

#[test]
fn recent_items_put_the_last_used_first_once_and_keep_ten() {
    let mut recent = Vec::new();
    for n in 0..12 {
        remember(&mut recent, n);
    }
    remember(&mut recent, 5);
    assert_eq!(recent, vec![5, 11, 10, 9, 8, 7, 6, 4, 3, 2]);
}
