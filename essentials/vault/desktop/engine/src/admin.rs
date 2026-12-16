use std::collections::BTreeMap;

use openbase_desktop::AppClient;

use crate::bridge::{KeyCheck, ManageView, MemberRole, MemberRow, PersonRow, PictureView, RotationView};
use crate::device::DeviceStore;
use crate::manage::{PersonKey, Role, Rotation};
use crate::sealing::{VAULT_COLORS, VAULT_ICONS, VaultAvatar, VaultLabel};
use crate::session::Session;
use crate::vaults::{VaultError, Vaults};

const FOUND: u32 = 20;

pub enum MemberChange {
    Add { person: String, fingerprint: String, role: Role },
    Remove(String),
    Role(String, Role),
}

pub enum Act {
    Open(Option<String>),
    Create(VaultLabel),
    Relabel(String, u64, VaultLabel),
    Find(String),
    Check(String),
    Member { vault: String, expected_version: u64, change: MemberChange },
    Prepare,
    Start,
    Resume,
    Step,
    Abort,
}

#[derive(Default)]
pub struct Admin {
    vault: Option<String>,
    found: Vec<PersonRow>,
    candidate: Option<PersonKey>,
    keys: Vec<PersonKey>,
    running: bool,
    busy: bool,
    problem: Option<String>,
    label_save_attempts: u64,
}

#[derive(Default)]
pub struct Outcome {
    pub created: Option<String>,
    pub again: bool,
    pub problem: Option<String>,
}

pub fn label(name: String, description: Option<String>, color: &str, icon: &str) -> Option<VaultLabel> {
    if !VAULT_COLORS.contains(&color) || !VAULT_ICONS.contains(&icon) {
        return None;
    }
    Some(VaultLabel { description, name, avatar: VaultAvatar { color: color.into(), icon: icon.into() } })
}

fn role(role: Role) -> MemberRole {
    match role {
        Role::Owner => MemberRole::Owner,
        Role::Editor => MemberRole::Editor,
        Role::Viewer => MemberRole::Viewer,
    }
}

pub fn wanted(role: MemberRole) -> Role {
    match role {
        MemberRole::Owner => Role::Owner,
        MemberRole::Editor => Role::Editor,
        MemberRole::Viewer => Role::Viewer,
    }
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

pub struct Context<'a, S: DeviceStore> {
    pub vaults: &'a mut Vaults<S>,
    pub session: &'a mut Session,
    pub client: &'a AppClient,
    pub names: &'a mut BTreeMap<String, String>,
}

impl<S: DeviceStore> Context<'_, S> {
    fn name(&self, person: &str) -> String {
        self.names.get(person).cloned().unwrap_or_else(|| person.into())
    }

    fn learn(&mut self, people: &[String]) {
        let unknown: Vec<String> = people.iter().filter(|p| !self.names.contains_key(*p)).cloned().collect();
        if unknown.is_empty() {
            return;
        }
        if let Ok(found) = self.client.people(&unknown, None, count(unknown.len())) {
            self.names.extend(found.into_iter().filter(|p| !p.name.is_empty()).map(|p| (p.id, p.name)));
        }
    }

    fn check(&self, key: &PersonKey) -> KeyCheck {
        KeyCheck { person: key.person.clone(), name: self.name(&key.person), fingerprint: key.fingerprint.clone(), verified: key.verified }
    }
}

fn message(e: &VaultError) -> String {
    crate::core::message(e)
}

fn people_search_problem(error: &openbase_desktop::ApiError) -> String {
    let reason = crate::text::api_code(error);
    crate::text::msg_with("manage.peopleSearchFailed", &[("reason", &reason)])
}

#[cfg(test)]
#[test]
fn people_search_displays_localizable_status_not_raw_server_text() {
    let error = openbase_desktop::ApiError::Network("synthetic transport detail".into());
    let displayed = people_search_problem(&error);
    assert_eq!(displayed, crate::text::msg_with("manage.peopleSearchFailed", &[("reason", &crate::text::msg("offline"))]));
    assert!(!displayed.contains("synthetic transport detail"));
}

impl Admin {
    pub fn running(&self) -> bool {
        self.running
    }

    pub fn stop(&mut self) {
        self.running = false;
        self.busy = false;
    }

    pub fn run<S: DeviceStore>(&mut self, act: Act, cx: &mut Context<'_, S>) -> Outcome {
        let mut outcome = Outcome::default();
        if let Act::Open(vault) = act {
            // A late sheet dismissal or a request to show another vault must
            // not tear down the active rotation. Lock still stops it.
            if self.running {
                return outcome;
            }
            *self = Admin { vault, ..Admin::default() };
            if let Some(settings) = self.vault.as_deref().and_then(|v| cx.vaults.settings(cx.session, v)) {
                cx.learn(&settings.members.iter().map(|m| m.person.clone()).collect::<Vec<_>>());
            }
            return outcome;
        }
        if let Act::Create(label) = act {
            match cx.vaults.create_vault(cx.session, &label) {
                Ok(id) => outcome.created = Some(id),
                Err(e) => outcome.problem = Some(message(&e)),
            }
            return outcome;
        }
        let Some(vault) = self.vault.clone() else { return outcome };
        self.problem = None;
        let result = match act {
            Act::Open(_) | Act::Create(_) => Ok(()),
            Act::Relabel(target, expected_version, label) => {
                if target != vault {
                    return outcome;
                }
                self.label_save_attempts += 1;
                cx.vaults.relabel(cx.session, &vault, expected_version, &label)
            }
            Act::Find(query) => {
                self.find(&vault, query.trim(), cx);
                Ok(())
            }
            Act::Check(person) => cx.vaults.person_key(cx.session, &person).map(|key| {
                cx.learn(std::slice::from_ref(&key.person));
                self.candidate = Some(key);
            }),
            Act::Member { vault: target, expected_version, change } => {
                if target != vault {
                    return outcome;
                }
                let current = cx.vaults.settings(cx.session, &vault).map(|view| view.version);
                if current != Some(expected_version) {
                    Err(VaultError::Refused(crate::text::msg("vaultChanged")))
                } else {
                    match change {
                        MemberChange::Add { person, fingerprint, role } => {
                            match self.candidate.as_ref().filter(|key| key.person == person && key.fingerprint == fingerprint) {
                                Some(key) => cx.vaults.grant(cx.session, &vault, key, role).inspect(|()| {
                                    self.candidate = None;
                                    self.found.clear();
                                }),
                                None => Err(VaultError::Refused(crate::text::msg("manage.candidateChanged"))),
                            }
                        }
                        MemberChange::Remove(person) => cx.vaults.revoke(cx.session, &vault, &person),
                        MemberChange::Role(person, role) => cx.vaults.change_role(cx.session, &vault, &person, role),
                    }
                }
            }
            Act::Prepare => cx.vaults.rotation_keys(cx.session, &vault).map(|keys| {
                cx.learn(&keys.iter().map(|k| k.person.clone()).collect::<Vec<_>>());
                self.keys = keys;
            }),
            Act::Start => {
                let keys = std::mem::take(&mut self.keys);
                cx.vaults.start_rotation(cx.session, &vault, &keys).map(|()| {
                    self.running = true;
                    outcome.again = true;
                })
            }
            Act::Resume | Act::Step => self.step(&vault, cx, &mut outcome),
            Act::Abort => cx.vaults.abort_rotation(cx.session, &vault),
        };
        self.busy = outcome.again;
        if let Err(e) = result {
            self.running = false;
            self.busy = false;
            self.problem = Some(message(&e));
        }
        outcome
    }

    fn step<S: DeviceStore>(&mut self, vault: &str, cx: &mut Context<'_, S>, outcome: &mut Outcome) -> Result<(), VaultError> {
        self.running = true;
        let step = cx.vaults.rotate(cx.session, vault)?;
        self.running = step != Rotation::Settled;
        outcome.again = self.running;
        Ok(())
    }

    fn find<S: DeviceStore>(&mut self, vault: &str, query: &str, cx: &mut Context<'_, S>) {
        self.found.clear();
        if query.is_empty() {
            return;
        }
        let members: Vec<String> =
            cx.vaults.settings(cx.session, vault).map(|s| s.members.into_iter().map(|m| m.person).collect()).unwrap_or_default();
        match cx.client.people(&[], Some(query), FOUND) {
            Ok(people) => {
                for person in people.into_iter().filter(|p| !members.contains(&p.id)) {
                    if !person.name.is_empty() {
                        cx.names.insert(person.id.clone(), person.name.clone());
                    }
                    self.found.push(PersonRow { name: if person.name.is_empty() { person.id.clone() } else { person.name }, id: person.id });
                }
            }
            Err(error) => self.problem = Some(people_search_problem(&error)),
        }
    }

    pub fn view<S: DeviceStore>(&self, cx: &mut Context<'_, S>) -> Option<ManageView> {
        let vault = self.vault.as_deref()?;
        let settings = cx.vaults.settings(cx.session, vault)?;
        let me = cx.session.identity().ok()?.person_id().to_owned();
        let members = settings
            .members
            .iter()
            .map(|m| MemberRow { id: m.person.clone(), name: cx.name(&m.person), role: role(m.role), me: m.person == me })
            .collect();
        let rotation = match settings.rotation {
            Rotation::Settled => RotationView::Settled,
            Rotation::Required => RotationView::Required,
            Rotation::Pending { done, total } => RotationView::Pending { done: count(done), total: count(total), running: self.running },
        };
        Some(ManageView {
            vault: vault.into(),
            name: settings.label.name,
            description: settings.label.description,
            version: settings.version,
            label_save_attempts: self.label_save_attempts,
            picture: PictureView { color: settings.label.avatar.color, icon: settings.label.avatar.icon },
            shared: settings.shared,
            owner: settings.owner,
            members,
            rotation,
            found: self.found.clone(),
            candidate: self.candidate.as_ref().map(|key| cx.check(key)),
            rotation_keys: self.keys.iter().map(|key| cx.check(key)).collect(),
            busy: self.busy,
            problem: self.problem.clone(),
        })
    }
}
