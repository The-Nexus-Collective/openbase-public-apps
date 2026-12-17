use crate::cli_edit::{apply, category, generated, parse_assignment, recipe};
use crate::core::blank;
use crate::generator::Recipe;
use crate::item::Contents;
use crate::item_types;
use crate::secret_ref::SecretRefError;

fn login(assignments: &[&str]) -> Contents {
    let mut contents = Contents { title: "GitHub".into(), ..blank() };
    set(&mut contents, assignments);
    contents
}

fn set(contents: &mut Contents, assignments: &[&str]) {
    let parsed: Vec<_> = assignments.iter().map(|text| parse_assignment(text).unwrap()).collect();
    apply(contents, &parsed).unwrap();
}

fn field<'c>(contents: &'c Contents, section: &str, label: &str) -> &'c str {
    contents
        .sections
        .iter()
        .filter(|s| s.title == section)
        .flat_map(|s| &s.fields)
        .find(|f| f.label == label)
        .map(|f| f.value.as_str())
        .unwrap_or("<missing>")
}

fn refused<T>(result: Result<T, SecretRefError>) -> String {
    match result {
        Ok(_) => panic!("that was allowed"),
        Err(error) => error.to_string(),
    }
}

#[test]
fn sets_the_login_fields_a_person_names() {
    let contents = login(&["username=octocat", "password=hunter2", "notes=work account", "url=https://github.com"]);
    assert_eq!(contents.username, "octocat");
    assert_eq!(contents.password, "hunter2");
    assert_eq!(contents.notes, "work account");
    assert_eq!(contents.url, "https://github.com");
    assert!(contents.sections.is_empty());
}

#[test]
fn one_time_passwords_answer_to_every_name_the_help_lists() {
    for label in ["totp", "otp", "one-time password", "OTP"] {
        let contents = login(&[&format!("{label}=otpauth://totp/x?secret=JBSWY3DPEHPK3PXP")]);
        assert_eq!(contents.totp, "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP", "{label}");
    }
}

#[test]
fn a_field_a_login_does_not_have_becomes_a_custom_one() {
    let contents = login(&["recovery code=12345", "Work.employee id=42"]);
    assert_eq!(field(&contents, "", "recovery code"), "12345");
    assert_eq!(field(&contents, "Work", "employee id"), "42");
}

#[test]
fn a_type_suffix_conceals_a_new_field() {
    let contents = login(&["recovery code[password]=12345", "note[text]=open"]);
    let hidden = contents.sections.iter().flat_map(|s| &s.fields).find(|f| f.label == "recovery code").unwrap();
    let shown = contents.sections.iter().flat_map(|s| &s.fields).find(|f| f.label == "note").unwrap();
    assert!(hidden.concealed);
    assert!(!shown.concealed);
    assert_eq!(hidden.extra.get("kind").and_then(|k| k.as_str()), Some("password"));
}

#[test]
fn a_template_field_is_found_by_its_id_and_by_its_label() {
    let mut contents = category("Credit Card").unwrap();
    contents.title = "Visa".into();
    set(&mut contents, &["cardholder=Ada Lovelace", "Verification number=123", "Additional details.pin=4321"]);
    assert_eq!(field(&contents, "", "Cardholder name"), "Ada Lovelace");
    assert_eq!(field(&contents, "", "Verification number"), "123");
    assert_eq!(field(&contents, "Additional details", "PIN"), "4321");
    assert_eq!(contents.sections.len(), 3, "no section was added");
}

#[test]
fn a_categorys_own_username_wins_over_the_logins_built_in_one() {
    let mut contents = category("Server").unwrap();
    contents.title = "web-1".into();
    set(&mut contents, &["username=root", "password=hunter2", "url=https://web-1.example.com"]);
    assert_eq!(field(&contents, "", "Username"), "root");
    assert_eq!(field(&contents, "", "Password"), "hunter2");
    assert_eq!(field(&contents, "", "URL"), "https://web-1.example.com");
    assert!(contents.username.is_empty(), "the hidden login field stayed empty");
    assert!(contents.password.is_empty());
    assert!(contents.url.is_empty());
}

#[test]
fn a_section_name_picks_between_fields_that_share_a_label() {
    let mut contents = category("Server").unwrap();
    contents.title = "web-1".into();
    set(&mut contents, &["Hosting provider.Website=https://host.example.com"]);
    assert_eq!(field(&contents, "Hosting provider", "Website"), "https://host.example.com");
    assert_eq!(field(&contents, "", "URL"), "");
}

#[test]
fn an_escaped_dot_stays_part_of_a_label() {
    let contents = login(&[r"api\.key=abc"]);
    assert_eq!(field(&contents, "", "api.key"), "abc");
}

#[test]
fn an_empty_value_clears_a_field() {
    let mut contents = login(&["password=hunter2"]);
    set(&mut contents, &["password="]);
    assert!(contents.password.is_empty());
}

#[test]
fn an_assignment_without_a_field_or_a_value_is_refused() {
    assert!(refused(parse_assignment("password")).contains("sets no value"));
    assert!(refused(parse_assignment("=hunter2")).contains("names no field"));
    assert!(refused(parse_assignment("Work.=1")).contains("names no field"));
    assert!(refused(parse_assignment("code[nonsense]=1")).contains("is not a field type"));
}

#[test]
fn a_recipe_reads_its_classes_and_length() {
    assert_eq!(
        recipe("letters,digits,24").unwrap(),
        Recipe::Random { length: 24, letters: true, digits: true, symbols: false, avoid_ambiguous: false }
    );
    assert_eq!(recipe("").unwrap(), Recipe::Random { length: 32, letters: true, digits: true, symbols: true, avoid_ambiguous: false });
    assert!(refused(recipe("3")).contains("characters long"));
    assert!(refused(recipe("words")).contains("not part of a recipe"));
}

#[test]
fn a_generated_password_follows_its_recipe() {
    let password = generated("digits,16").unwrap();
    assert_eq!(password.len(), 16);
    assert!(password.chars().all(|c| c.is_ascii_digit()), "{}", password.len());
}

#[test]
fn an_unknown_category_lists_the_ones_vault_has() {
    let error = refused(category("Spaceship"));
    assert!(error.contains("no category called “Spaceship”"), "{error}");
    assert!(error.contains(item_types::LOGIN), "{error}");
}
