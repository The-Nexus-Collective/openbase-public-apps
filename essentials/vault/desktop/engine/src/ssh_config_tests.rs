use crate::ssh_config::{Candidate, order, parse};

type Key = (&'static str, &'static str, &'static str, &'static str);

const KEYS: [Key; 4] = [
    ("i-deploy", "Deploy", "v-private", "Private"),
    ("i-github", "GitHub", "v-private", "Private"),
    ("i-prod", "Prod", "v-work", "Work"),
    ("i-stage", "Stage", "v-work", "Work"),
];

fn offered(text: &str) -> Vec<&'static str> {
    let entries = parse(text).unwrap();
    order(&entries, ("w-acme", "Acme"), KEYS.to_vec(), |k| Candidate {
        item: k.0.into(),
        title: k.1.into(),
        vault: k.2.into(),
        vault_name: k.3.into(),
    })
    .into_iter()
    .map(|k| k.0)
    .collect()
}

#[test]
fn keys_are_offered_in_the_order_of_the_file_and_only_once() {
    let text = "[[ssh-keys]]\nitem = \"prod\"\n\n[[ssh-keys]]\nvault = \"Private\"\n\n[[ssh-keys]]\nitem = \"i-github\"\n";
    assert_eq!(offered(text), ["i-prod", "i-deploy", "i-github"]);
}

#[test]
fn item_vault_and_account_match_names_or_ids_without_regard_to_case() {
    assert_eq!(offered("[[ssh-keys]]\nvault = \"v-work\"\nitem = \"STAGE\"\n"), ["i-stage"]);
    assert_eq!(offered("[[ssh-keys]]\naccount = \"acme\"\nvault = \"work\"\n"), ["i-prod", "i-stage"]);
    assert_eq!(offered("[[ssh-keys]]\naccount = \"w-acme\"\n"), ["i-deploy", "i-github", "i-prod", "i-stage"]);
    assert!(offered("[[ssh-keys]]\naccount = \"Other\"\n").is_empty());
    assert!(offered("[[ssh-keys]]\nitem = \"Prod\"\nvault = \"Private\"\n").is_empty());
}

#[test]
fn an_empty_file_offers_nothing_and_mistakes_are_problems() {
    assert!(offered("").is_empty());
    assert!(parse("[[ssh-keys]]\nitme = \"GitHub\"\n").is_err());
    assert!(parse("[[ssh-keys]]\n").unwrap_err().contains("entry 1"));
    assert!(parse("[[ssh-keys]\n").is_err());
}
