use serde_json::json;

use crate::core::{item_view, link_sign_ins, sign_in_choices};
use crate::item::parse_contents;
use crate::vaults::Listed;

fn row(item: &str, title: &str, category: &str) -> Listed {
    Listed {
        vault: "v".into(),
        item: item.into(),
        title: title.into(),
        detail: String::new(),
        editable: true,
        created: None,
        modified: None,
        website: String::new(),
        category: category.into(),
    }
}

#[test]
fn sign_in_offers_the_vaults_other_logins_by_title_and_names_the_linked_one() {
    let items = [row("a", "zeta", "Login"), row("b", "Google", "Login"), row("c", "Notes", "Secure Note"), row("d", "apple", "Login")];
    let choices: Vec<_> = sign_in_choices(&items, Some("a")).into_iter().map(|c| c.title).collect();
    assert_eq!(choices, ["apple", "Google"]);

    let contents = parse_contents(json!({
        "title": "Shop", "kind": "login", "username": "", "password": "", "url": "", "notes": "",
        "sections": [{ "title": "", "fields": [
            { "label": "Sign in with", "value": "b", "concealed": false, "kind": "signIn" },
            { "label": "Sign in with", "value": "gone", "concealed": false, "kind": "signIn" },
        ] }],
    }))
    .unwrap();
    let mut view = item_view(row("s", "Shop", "Login"), Some(&contents), &[], None);
    link_sign_ins(&mut view, &items);
    let linked: Vec<_> = view.sections[0].fields.iter().map(|f| f.linked.clone()).collect();
    assert_eq!(linked, [Some("Google".to_string()), None]);
}
