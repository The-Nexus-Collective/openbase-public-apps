//! The engine's own words (notices, errors) in every language OpenBase.one speaks. The app sets
//! the language it shows before it starts the engine; dates are drawn by the app.

use std::sync::atomic::{AtomicU8, Ordering};

use openbase_desktop::ApiError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lang {
    En,
    De,
    Pl,
    Nb,
}

impl Lang {
    pub const ALL: [Lang; 4] = [Lang::En, Lang::De, Lang::Pl, Lang::Nb];

    pub fn of(tag: &str) -> Lang {
        let primary = tag.trim().split(['-', '_', '.']).next().unwrap_or_default().to_ascii_lowercase();
        match primary.as_str() {
            "de" => Lang::De,
            "pl" => Lang::Pl,
            "nb" | "no" | "nn" => Lang::Nb,
            _ => Lang::En,
        }
    }
}

static CURRENT: AtomicU8 = AtomicU8::new(0);

pub fn set(tag: &str) {
    let lang = Lang::of(tag);
    let at = Lang::ALL.iter().position(|l| *l == lang).unwrap_or_default();
    CURRENT.store(at as u8, Ordering::Relaxed);
}

pub fn current() -> Lang {
    Lang::ALL.get(CURRENT.load(Ordering::Relaxed) as usize).copied().unwrap_or(Lang::En)
}

pub struct Texts {
    pub sign_in_again: &'static str,
    pub forbidden: &'static str,
    pub not_found: &'static str,
    pub too_large: &'static str,
    pub offline: &'static str,
    pub sign_out_failed: &'static str,
    pub unexpected: &'static str,
    pub server_says: &'static str,
    pub sign_in_failed: &'static str,
    pub sign_in_no_workspace: &'static str,
    pub sign_in_timed_out: &'static str,
    pub sign_in_browser: &'static str,
    pub saved: &'static str,
    pub not_saved: &'static str,
    pub removed: &'static str,
    pub not_removed: &'static str,
    pub answered: &'static str,
    pub not_answered: &'static str,
    pub untitled: &'static str,
    pub undone: &'static str,
    pub not_undone: &'static str,
    pub meeting_failed: &'static str,
    pub meeting_wait: &'static str,
}

const EN: Texts = Texts {
    sign_in_again: "Please sign in again.",
    forbidden: "You do not have permission for this.",
    not_found: "Not found.",
    too_large: "Too large.",
    offline: "No connection to the server.",
    sign_out_failed: "Couldn’t sign out. Try again.",
    unexpected: "Unexpected answer from the server.",
    server_says: "The server answers with {}.",
    sign_in_failed: "The sign-in failed: {}",
    sign_in_no_workspace: "You are not in a workspace yet. Create one in the browser or ask to be invited.",
    sign_in_timed_out: "The sign-in in the browser was not finished.",
    sign_in_browser: "The browser could not be opened.",
    saved: "Saved.",
    not_saved: "Not saved: {}",
    removed: "Deleted.",
    not_removed: "Not deleted: {}",
    answered: "Your answer was sent.",
    not_answered: "Your answer was not sent: {}",
    untitled: "(no title)",
    undone: "Undone.",
    not_undone: "Not undone: {}",
    meeting_failed: "The video meeting could not be opened: {}",
    meeting_wait: "You are not let into the video meeting yet. Try again in a moment.",
};

const DE: Texts = Texts {
    sign_in_again: "Bitte melde dich erneut an.",
    forbidden: "Dafür fehlen dir die Rechte.",
    not_found: "Nicht gefunden.",
    too_large: "Zu groß.",
    offline: "Keine Verbindung zum Server.",
    sign_out_failed: "Die Abmeldung ist fehlgeschlagen. Versuche es erneut.",
    unexpected: "Unerwartete Antwort vom Server.",
    server_says: "Der Server antwortet mit {}.",
    sign_in_failed: "Die Anmeldung ist fehlgeschlagen: {}",
    sign_in_no_workspace: "Du bist noch in keinem Workspace. Lege im Browser einen an oder lass dich einladen.",
    sign_in_timed_out: "Die Anmeldung im Browser wurde nicht abgeschlossen.",
    sign_in_browser: "Der Browser ließ sich nicht öffnen.",
    saved: "Gespeichert.",
    not_saved: "Nicht gespeichert: {}",
    removed: "Gelöscht.",
    not_removed: "Nicht gelöscht: {}",
    answered: "Deine Antwort wurde gesendet.",
    not_answered: "Deine Antwort wurde nicht gesendet: {}",
    untitled: "(ohne Titel)",
    undone: "Rückgängig gemacht.",
    not_undone: "Nicht rückgängig gemacht: {}",
    meeting_failed: "Das Videomeeting konnte nicht geöffnet werden: {}",
    meeting_wait: "Du bist noch nicht ins Videomeeting eingelassen. Versuche es gleich noch einmal.",
};

const PL: Texts = Texts {
    sign_in_again: "Zaloguj się ponownie.",
    forbidden: "Nie masz do tego uprawnień.",
    not_found: "Nie znaleziono.",
    too_large: "Za duże.",
    offline: "Brak połączenia z serwerem.",
    sign_out_failed: "Nie udało się wylogować. Spróbuj ponownie.",
    unexpected: "Nieoczekiwana odpowiedź serwera.",
    server_says: "Serwer odpowiada kodem {}.",
    sign_in_failed: "Logowanie nie powiodło się: {}",
    sign_in_no_workspace: "Nie należysz jeszcze do żadnego workspace’u. Utwórz go w przeglądarce lub poproś o zaproszenie.",
    sign_in_timed_out: "Logowanie w przeglądarce nie zostało dokończone.",
    sign_in_browser: "Nie udało się otworzyć przeglądarki.",
    saved: "Zapisano.",
    not_saved: "Nie zapisano: {}",
    removed: "Usunięto.",
    not_removed: "Nie usunięto: {}",
    answered: "Twoja odpowiedź została wysłana.",
    not_answered: "Twoja odpowiedź nie została wysłana: {}",
    untitled: "(bez tytułu)",
    undone: "Cofnięto.",
    not_undone: "Nie cofnięto: {}",
    meeting_failed: "Nie udało się otworzyć spotkania wideo: {}",
    meeting_wait: "Nie masz jeszcze dostępu do spotkania wideo. Spróbuj ponownie za chwilę.",
};

const NB: Texts = Texts {
    sign_in_again: "Logg inn på nytt.",
    forbidden: "Du har ikke tillatelse til dette.",
    not_found: "Ikke funnet.",
    too_large: "For stort.",
    offline: "Ingen forbindelse til serveren.",
    sign_out_failed: "Kunne ikke logge ut. Prøv igjen.",
    unexpected: "Uventet svar fra serveren.",
    server_says: "Serveren svarer med {}.",
    sign_in_failed: "Innloggingen mislyktes: {}",
    sign_in_no_workspace: "Du er ikke med i et arbeidsområde ennå. Opprett et i nettleseren eller be om en invitasjon.",
    sign_in_timed_out: "Innloggingen i nettleseren ble ikke fullført.",
    sign_in_browser: "Nettleseren kunne ikke åpnes.",
    saved: "Lagret.",
    not_saved: "Ikke lagret: {}",
    removed: "Slettet.",
    not_removed: "Ikke slettet: {}",
    answered: "Svaret ditt ble sendt.",
    not_answered: "Svaret ditt ble ikke sendt: {}",
    untitled: "(uten tittel)",
    undone: "Angret.",
    not_undone: "Ikke angret: {}",
    meeting_failed: "Videomøtet kunne ikke åpnes: {}",
    meeting_wait: "Du er ikke sluppet inn i videomøtet ennå. Prøv igjen om litt.",
};

pub fn t() -> &'static Texts {
    match current() {
        Lang::En => &EN,
        Lang::De => &DE,
        Lang::Pl => &PL,
        Lang::Nb => &NB,
    }
}

pub fn fill(text: &str, value: &str) -> String {
    text.replacen("{}", value, 1)
}

/// What the person reads when a call failed; an app's refusal keeps the sentence its action wrote.
pub fn error(e: &ApiError) -> String {
    let t = t();
    match e {
        ApiError::Unauthorized => t.sign_in_again.into(),
        ApiError::Forbidden => t.forbidden.into(),
        ApiError::NotFound => t.not_found.into(),
        ApiError::TooLarge => t.too_large.into(),
        ApiError::Network(_) => t.offline.into(),
        ApiError::Status(_, message) if !message.is_empty() => message.clone(),
        ApiError::Status(code, _) => fill(t.server_says, &code.to_string()),
        ApiError::Locked | ApiError::Invalid(_) => t.unexpected.into(),
    }
}

/// Why a sign-in in the browser did not finish, as the person reads it.
pub fn sign_in_error(e: &openbase_desktop::signin::SignInError) -> String {
    use openbase_desktop::signin::SignInError;
    let t = t();
    match e {
        SignInError::NoWorkspace => t.sign_in_no_workspace.into(),
        SignInError::TimedOut => t.sign_in_timed_out.into(),
        SignInError::Browser(why) => {
            log::warn!("no browser for the sign-in: {why}");
            t.sign_in_browser.into()
        }
        SignInError::Failed(why) => {
            log::warn!("sign-in failed: {why}");
            t.unexpected.into()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_language_is_reached_by_its_tags() {
        assert_eq!(Lang::of("de-DE"), Lang::De);
        assert_eq!(Lang::of("nb_NO"), Lang::Nb);
        assert_eq!(Lang::of("pl"), Lang::Pl);
        assert_eq!(Lang::of("fr"), Lang::En);
    }

    #[test]
    fn every_text_keeps_its_place() {
        for texts in [&EN, &DE, &PL, &NB] {
            for text in [
                texts.server_says,
                texts.sign_in_failed,
                texts.not_saved,
                texts.not_removed,
                texts.not_answered,
                texts.not_undone,
                texts.meeting_failed,
            ] {
                assert_eq!(text.matches("{}").count(), 1, "{text}");
            }
        }
    }
}
