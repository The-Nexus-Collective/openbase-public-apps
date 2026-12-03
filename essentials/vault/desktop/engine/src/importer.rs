use zeroize::Zeroizing;

use crate::bitwarden::parse_bitwarden;
use crate::bridge::{ImportReportRow, ImportSourceRow, ImportTargetRow, ImportView, SkippedRow};
use crate::csv_import::parse_csv;
use crate::device::DeviceStore;
use crate::import::{Import, default_targets};
use crate::onepux::{ImportError, MAX_EXPORT_BYTES, ParsedVault, parse_onepux};
use crate::session::Session;
use crate::text::{msg, msg_with};
use crate::vaults::Vaults;

pub enum ImportAct {
    File(Zeroizing<Vec<u8>>, bool),
    Target(usize, Option<String>),
    Start,
    Step,
    Close,
}

#[derive(Default)]
pub struct Importer {
    open: bool,
    sources: Vec<ParsedVault>,
    targets: Vec<Option<String>>,
    index: usize,
    current: Option<Import>,
    reports: Vec<ImportReportRow>,
    running: bool,
    problem: Option<String>,
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

fn report(source: &ParsedVault, imported: usize, already: usize) -> ImportReportRow {
    ImportReportRow {
        name: source.name.clone(),
        imported: count(imported),
        already: count(already),
        shared: source.shared,
        skipped: source.skipped.iter().map(|s| SkippedRow { title: s.title.clone(), reason: s.reason.clone() }).collect(),
    }
}

pub fn parse_file(bytes: &[u8], include_archived: bool) -> Result<Vec<ParsedVault>, ImportError> {
    if bytes.starts_with(b"PK") {
        return parse_onepux(bytes, include_archived);
    }
    if bytes.contains(&0) {
        return Err(ImportError::UnknownFile);
    }
    match bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes).iter().find(|b| !b.is_ascii_whitespace()) {
        Some(b'{') => parse_bitwarden(bytes, include_archived),
        Some(_) => parse_csv(bytes, include_archived),
        None => Err(ImportError::UnknownFile),
    }
}

impl Importer {
    pub fn running(&self) -> bool {
        self.running
    }

    pub fn stop(&mut self) {
        self.running = false;
        self.current = None;
    }

    pub fn run<S: DeviceStore>(&mut self, act: ImportAct, vaults: &mut Vaults<S>, session: &mut Session) -> bool {
        self.problem = None;
        match act {
            ImportAct::File(bytes, include_archived) => {
                *self = Importer { open: true, ..Importer::default() };
                if bytes.len() > MAX_EXPORT_BYTES {
                    self.problem = Some(msg("importFileTooLarge"));
                    return false;
                }
                match parse_file(&bytes, include_archived) {
                    Ok(sources) => {
                        self.targets = default_targets(&sources, &vaults.import_targets(session));
                        self.sources = sources;
                    }
                    Err(e) => self.problem = Some(e.to_string()),
                }
                false
            }
            ImportAct::Target(index, target) => {
                let allowed = target.as_ref().is_none_or(|t| vaults.import_targets(session).iter().any(|v| &v.vault == t));
                if let Some(slot) = self.targets.get_mut(index).filter(|_| allowed && !self.running) {
                    *slot = target;
                }
                false
            }
            ImportAct::Start => {
                if self.running || !self.sources.iter().any(|s| !s.items.is_empty()) {
                    return false;
                }
                self.running = true;
                self.index = 0;
                self.reports.clear();
                true
            }
            ImportAct::Step => self.step(vaults, session),
            ImportAct::Close => {
                *self = Importer::default();
                false
            }
        }
    }

    fn step<S: DeviceStore>(&mut self, vaults: &mut Vaults<S>, session: &mut Session) -> bool {
        if !self.running {
            return false;
        }
        let Some(source) = self.sources.get(self.index) else {
            self.running = false;
            self.sources.clear();
            return false;
        };
        if source.items.is_empty() {
            self.reports.push(report(source, 0, 0));
            self.index += 1;
            return true;
        }
        let outcome = match self.current.take() {
            Some(import) => Ok(import),
            None => vaults.import_into(session, self.targets.get(self.index).cloned().flatten().as_deref(), source),
        }
        .and_then(|mut import| vaults.import_batch(session, &mut import).map(|more| (import, more)));
        match outcome {
            Ok((import, true)) => self.current = Some(import),
            Ok((import, false)) => {
                self.reports.push(report(source, import.imported, import.already));
                self.index += 1;
            }
            Err(e) => {
                self.problem = Some(crate::core::message(&e));
                self.running = false;
            }
        }
        self.running
    }

    pub fn view(&self) -> Option<ImportView> {
        if !self.open {
            return None;
        }
        let progress = self.running.then(|| {
            let name = self.sources.get(self.index).map_or_else(String::new, |s| s.name.clone());
            match &self.current {
                Some(import) => {
                    msg_with("importingProgress", &[("name", &name), ("done", &import.processed().to_string()), ("total", &import.total.to_string())])
                }
                None => msg_with("importPreparing", &[("name", &name)]),
            }
        });
        Some(ImportView {
            sources: self
                .sources
                .iter()
                .zip(&self.targets)
                .map(|(s, t)| ImportSourceRow {
                    name: s.name.clone(),
                    items: count(s.items.len()),
                    skipped: count(s.skipped.len()),
                    shared: s.shared,
                    target: t.clone(),
                })
                .collect(),
            targets: Vec::new(),
            progress,
            reports: self.reports.clone(),
            running: self.running,
            problem: self.problem.clone(),
        })
    }

    pub fn with_targets<S: DeviceStore>(&self, vaults: &mut Vaults<S>, session: &mut Session) -> Option<ImportView> {
        let mut view = self.view()?;
        view.targets = vaults.import_targets(session).into_iter().map(|t| ImportTargetRow { id: t.vault, name: t.name }).collect();
        Some(view)
    }
}
