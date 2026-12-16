use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use p256::ecdsa::signature::Verifier;
use p256::ecdsa::{DerSignature, VerifyingKey};
use sha2::{Digest, Sha256};

use crate::autofill::{AutoFill, FillError, FillUnlock, PasskeyCreate, PasskeyVault};
use crate::device::Scope;
use crate::fill::{Browse, Failure, unlock};
use crate::fill_tests::{Mac, NOW, Strict, mac, password, path};
use crate::outbox::{Entry, Outbox};
use crate::passkeys::{Create, TargetVault, identities, save_elsewhere, sync_outbox};
use crate::session_tests::{PASSWORD, person};
use crate::vaults_tests::scope;

fn how() -> FillUnlock {
    FillUnlock::Password { password: String::from_utf8(PASSWORD.to_vec()).unwrap() }
}

fn autofill(mac: &Mac) -> std::sync::Arc<AutoFill> {
    AutoFill::new(mac.dir.path().to_string_lossy().into(), None, 0)
}

fn outbox(mac: &Mac) -> Outbox {
    Outbox::beside(&path(mac.dir.path()))
}

fn ask(vault: &str, login: Option<&str>) -> PasskeyCreate {
    PasskeyCreate {
        vault: vault.into(),
        login: login.map(String::from),
        rp_id: "bank.com".into(),
        user_name: "ana".into(),
        user_handle: b"ana-handle".to_vec(),
        client_data_hash: vec![1; 32],
        algorithms: vec![-8, -7],
    }
}

fn public_key(attestation_object: &[u8]) -> VerifyingKey {
    let cose = &attestation_object[attestation_object.len() - 77..];
    assert_eq!(&cose[..10], [0xA5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]);
    let point = [&[4u8][..], &cose[10..42], &cose[45..77]].concat();
    VerifyingKey::from_sec1_bytes(&point).unwrap()
}

fn verifies(key: &VerifyingKey, authenticator_data: &[u8], hash: &[u8], signature: &[u8]) -> bool {
    key.verify(&[authenticator_data, hash].concat(), &DerSignature::try_from(signature).unwrap()).is_ok()
}

#[test]
fn the_extension_creates_a_sealed_outbox_entry_and_signs_in_with_it_before_the_app_uploads() {
    let mac = mac();
    let autofill = autofill(&mac);
    let picker = autofill.browse("w".into(), how()).unwrap();
    let targets = picker.passkey_targets("bank.com".into());
    assert_eq!(targets.vaults, [PasskeyVault { id: mac.vault.clone(), name: "Personal".into(), personal: false }]);
    assert_eq!(
        targets.logins.iter().map(|l| (l.item.as_str(), l.title.as_str(), l.has_passkey)).collect::<Vec<_>>(),
        [(mac.bank.as_str(), "Bank", false)]
    );
    let created = picker.create_passkey(ask(&mac.vault, None)).unwrap();
    assert!(picker.passkeys("bank.com".into(), Vec::new()).is_empty());

    let entries = outbox(&mac).entries(&scope());
    assert_eq!(entries.len(), 1);
    assert_eq!(created.record, entries[0].record());
    let file = std::fs::read_to_string(mac.dir.path().join("vault-example.com.outbox").join(format!("{}.json", entries[0].id))).unwrap();
    for plain in ["bank.com", "ana", "privateKey", &URL_SAFE_NO_PAD.encode(&created.credential_id)] {
        assert!(!file.contains(plain), "{plain} in the outbox file");
    }
    assert!(mac.app.store.items(&scope(), &mac.vault).unwrap().len() == 3);

    let picker = autofill.browse("w".into(), how()).unwrap();
    let rows = picker.passkeys("bank.com".into(), Vec::new());
    assert_eq!(
        rows.iter().map(|r| (r.record.as_str(), r.title.as_str(), r.user_name.as_str(), r.vault_name.as_str(), r.pending)).collect::<Vec<_>>(),
        [(created.record.as_str(), "bank.com", "ana", "Personal", true)]
    );
    assert!(picker.passkeys("www.bank.com".into(), Vec::new()).is_empty());
    assert!(picker.passkeys("bank.com".into(), vec![vec![0; 16]]).is_empty());
    assert!(picker.has_excluded("bank.com".into(), vec![vec![0; 16], created.credential_id.clone()]));
    assert!(!picker.has_excluded("bank.com".into(), vec![vec![0; 16]]));
    assert!(!picker.has_excluded("bank.com".into(), Vec::new()));
    let key = public_key(&created.attestation_object);
    let signed = picker.sign_passkey(created.credential_id.clone(), "bank.com".into(), vec![2; 32]).unwrap();
    assert_eq!((signed.user_handle.as_slice(), signed.authenticator_data[32]), (b"ana-handle".as_slice(), 0x1D));
    assert_eq!(&signed.authenticator_data[..32], Sha256::digest(b"bank.com").as_slice());
    assert!(verifies(&key, &signed.authenticator_data, &[2; 32], &signed.signature));
    assert!(picker.passkeys("bank.com".into(), Vec::new()).is_empty());

    let again = autofill.sign_passkey(created.record.clone(), created.credential_id.clone(), "bank.com".into(), vec![3; 32], how()).unwrap();
    assert!(verifies(&key, &again.authenticator_data, &[3; 32], &again.signature));
    let wrong = autofill.sign_passkey(created.record.clone(), created.credential_id.clone(), "evil.com".into(), vec![3; 32], how());
    assert!(matches!(wrong, Err(FillError::Refused { .. })));
}

#[test]
fn the_app_uploads_new_logins_and_passkeys_added_to_existing_logins_once_and_the_extension_then_signs_from_the_cache() {
    let mut mac = mac();
    let autofill = autofill(&mac);
    let fresh = autofill.browse("w".into(), how()).unwrap().create_passkey(ask(&mac.vault, None)).unwrap();
    let added = autofill.browse("w".into(), how()).unwrap().create_passkey(ask(&mac.vault, Some(&mac.bank))).unwrap();

    let mut session = mac.world.session();
    mac.app.sync(&mut session).unwrap();
    let (uploaded, left) = sync_outbox(&outbox(&mac), &mut mac.app, &mut session, true);
    assert_eq!(uploaded, ["Personal", "Personal"]);
    assert!(left.is_empty());
    assert!(outbox(&mac).entries(&scope()).is_empty());

    let bank = mac.world.server_item(&mac.bank, &mac.key);
    assert_eq!((bank["password"].as_str(), bank["title"].as_str()), (Some("bank-pw"), Some("Bank")));
    assert_eq!(bank["passkey"]["credentialId"].as_str(), Some(URL_SAFE_NO_PAD.encode(&added.credential_id).as_str()));
    let logins = mac.app.logins(&mut session);
    let new = logins.iter().find(|(l, _)| l.title == "bank.com").unwrap().1;
    assert_eq!((new.url.as_str(), new.username.as_str(), new.password.as_str()), ("https://bank.com", "ana", ""));
    assert_eq!(new.passkey.as_ref().unwrap().credential_id, URL_SAFE_NO_PAD.encode(&fresh.credential_id));
    let found = identities("w", logins.iter().map(|(l, c)| (l.vault.as_str(), l.item.as_str(), *c)));
    assert_eq!(found.iter().map(|i| (i.rp_id.as_str(), i.user_handle.as_slice())).collect::<Vec<_>>(), [("bank.com", b"ana-handle".as_slice()); 2]);
    assert!(found.iter().any(|i| i.record == crate::matching::record("w", &mac.vault, &mac.bank) && i.credential_id == added.credential_id));
    let saves = mac.world.fake.state().calls.iter().filter(|c| *c == "saveItem").count();
    assert!(sync_outbox(&outbox(&mac), &mut mac.app, &mut session, true).0.is_empty());
    assert_eq!(mac.world.fake.state().calls.iter().filter(|c| *c == "saveItem").count(), saves);

    let picker = autofill.browse("w".into(), how()).unwrap();
    let rows = picker.passkeys("bank.com".into(), Vec::new());
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|r| !r.pending && !r.record.contains("outbox-")));
    let signed = picker.sign_passkey(added.credential_id.clone(), "bank.com".into(), vec![4; 32]).unwrap();
    assert!(verifies(&public_key(&added.attestation_object), &signed.authenticator_data, &[4; 32], &signed.signature));
}

fn browse(mac: &Mac) -> Browse<Strict<'static>> {
    let vaults = mac.extension();
    let session = unlock(&vaults.device, &mac.cached(), &password(), mac.world.clock.clone()).unwrap();
    let mut browse = Browse::open("w", vaults, session).unwrap();
    browse.load_outbox(outbox(mac));
    browse
}

fn create(vault: &str) -> Create {
    let ask = ask(vault, None);
    Create {
        vault: ask.vault,
        login: ask.login,
        rp_id: ask.rp_id,
        user_name: ask.user_name,
        user_handle: ask.user_handle,
        client_data_hash: ask.client_data_hash,
        algorithms: ask.algorithms,
    }
}

#[test]
fn viewers_sign_in_but_cannot_create_and_a_refused_upload_waits_until_saved_to_another_vault() {
    let mut mac = mac();
    let owner = person("owner");
    let (team, _) = mac.world.vault(&owner, &[(&mac.world.me, "editor")], "Team");
    let mut session = mac.world.session();
    mac.app.sync(&mut session).unwrap();
    mac.app.confirm(&mut session, &team).unwrap();
    let names = |vaults: Vec<TargetVault>| vaults.into_iter().map(|v| v.name).collect::<Vec<_>>();
    assert_eq!(names(browse(&mac).targets("bank.com").0), ["Personal", "Team"]);
    let created = browse(&mac).create(&create(&team), NOW).unwrap();

    {
        let mut state = mac.world.fake.state();
        let vault = state.vaults.get_mut(&team).unwrap();
        vault.editors = Some(Vec::new());
        vault.viewers = Some(vec!["me".into()]);
        vault.version += 1;
    }
    mac.app.sync(&mut session).unwrap();
    let (uploaded, left) = sync_outbox(&outbox(&mac), &mut mac.app, &mut session, true);
    assert!(uploaded.is_empty());
    assert_eq!(left.len(), 1);
    assert_eq!((left[0].site.as_str(), left[0].user_name.as_str(), left[0].vault.as_str()), ("bank.com", "ana", "Team"));
    assert_eq!(left[0].problem, Some(crate::text::msg_with("vaultViewOnlyNamed", &[("vault", "Team")])));
    assert_eq!(left[0].identity.as_ref().map(|i| i.record.clone()), Some(created.record.clone()));

    let mut picker = browse(&mac);
    assert_eq!(names(picker.targets("bank.com").0), ["Personal"]);
    let refused = picker.create(&create(&team), NOW).err();
    assert_eq!(refused, Some(Failure::Refused(crate::text::msg_with("viewOnlyNoPasskeys", &[("vault", "Team")]))));
    let rows = browse(&mac).passkeys("bank.com", &[]);
    assert_eq!(rows.iter().map(|r| (r.vault_name.as_str(), r.pending)).collect::<Vec<_>>(), [("Team", true)]);
    assert!(browse(&mac).sign("bank.com", &created.credential_id, &[5; 32]).is_ok());

    save_elsewhere(&outbox(&mac), &mut mac.app, &mut session, &left[0].id, &mac.vault).unwrap();
    assert!(outbox(&mac).entries(&scope()).is_empty());
    let moved =
        mac.app.logins(&mut session).into_iter().find(|(l, _)| l.vault == mac.vault && l.title == "bank.com").map(|(_, c)| c.clone()).unwrap();
    assert_eq!(moved.passkey.unwrap().credential_id, URL_SAFE_NO_PAD.encode(&created.credential_id));
}

#[test]
fn the_outbox_lists_only_this_persons_entries_reports_unreadable_ones_and_sign_out_clears_it() {
    let mut mac = mac();
    let autofill = autofill(&mac);
    autofill.browse("w".into(), how()).unwrap().create_passkey(ask(&mac.vault, None)).unwrap();
    let box_ = outbox(&mac);
    let mine = box_.entries(&scope()).remove(0);
    let other = Scope { workspace: "w".into(), person: "someone".into() };
    box_.put(&Entry { id: "00000000-0000-4000-8000-000000000001".into(), person: other.person.clone(), ..mine.clone() }).unwrap();
    box_.put(&Entry { id: "00000000-0000-4000-8000-000000000002".into(), ..mine.clone() }).unwrap();
    assert_eq!(box_.entries(&other).len(), 1);
    assert_eq!(box_.entries(&scope()).len(), 2);
    assert!(box_.put(&Entry { id: "../escape".into(), ..mine.clone() }).is_err());

    let mut session = mac.world.session();
    mac.app.sync(&mut session).unwrap();
    let (uploaded, left) = sync_outbox(&box_, &mut mac.app, &mut session, false);
    assert!(uploaded.is_empty());
    assert_eq!(left.len(), 2);
    let tampered = left.iter().find(|u| u.id.ends_with("0002")).unwrap();
    assert!(tampered.problem.as_deref().is_some_and(|p| p.contains("passkeyVaultLost")));
    assert_eq!(left.iter().find(|u| u.id == mine.id).map(|u| (u.site.as_str(), u.problem.is_none())), Some(("bank.com", true)));

    box_.clear(&scope());
    assert!(box_.entries(&scope()).is_empty());
    assert_eq!(box_.entries(&other).len(), 1);
}
