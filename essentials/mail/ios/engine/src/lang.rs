//! The engine's own words (list titles, notices, errors) in every language OpenBase.one speaks.
//! The app sets the language it shows before it starts the engine; dates are drawn by the app.

use std::sync::atomic::{AtomicU8, Ordering};

use openbase_desktop::ApiError;

use crate::view::FolderRole;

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
    select(Lang::of(tag));
}

pub fn select(lang: Lang) {
    let at = Lang::ALL.iter().position(|l| *l == lang).unwrap_or_default();
    CURRENT.store(at as u8, Ordering::Relaxed);
}

pub fn current() -> Lang {
    Lang::ALL.get(CURRENT.load(Ordering::Relaxed) as usize).copied().unwrap_or(Lang::En)
}

pub struct Roles {
    pub inbox: &'static str,
    pub drafts: &'static str,
    pub sent: &'static str,
    pub archive: &'static str,
    pub junk: &'static str,
    pub trash: &'static str,
}

pub struct Texts {
    pub all_inboxes: &'static str,
    pub starred: &'static str,
    pub unread: &'static str,
    /// The folders whose role the server named, as Mail on the web calls them.
    pub roles: Roles,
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
    pub sent: &'static str,
    pub queued: &'static str,
    pub not_sent: &'static str,
    pub refused: &'static str,
    pub not_sent_kept: &'static str,
    pub no_archive: &'static str,
    pub moved: &'static str,
    pub archived: &'static str,
    pub trashed: &'static str,
    pub deleted_forever: &'static str,
    pub answered: &'static str,
    pub draft_saved: &'static str,
    pub draft_discarded: &'static str,
    pub draft_waits: &'static str,
    pub too_late: &'static str,
    pub marked_spam: &'static str,
    pub moved_to_inbox: &'static str,
    pub no_junk: &'static str,
    pub no_inbox: &'static str,
    pub added_to_calendar: &'static str,
    pub removed_from_calendar: &'static str,
    pub booking_hidden: &'static str,
    pub saved_to_drive: &'static str,
    pub me: &'static str,
}

const EN: Texts = Texts {
    all_inboxes: "All inboxes",
    starred: "Starred",
    unread: "Unread",
    roles: Roles { inbox: "Inbox", drafts: "Drafts", sent: "Sent", archive: "Archive", junk: "Spam", trash: "Trash" },
    sign_in_again: "Please sign in again.",
    forbidden: "You do not have permission for this.",
    not_found: "Not found.",
    too_large: "The file is too large.",
    offline: "No connection to the server.",
    sign_out_failed: "Couldn’t sign out. Try again.",
    unexpected: "Unexpected answer from the server.",
    server_says: "The server answers with {}.",
    sign_in_failed: "The sign-in failed: {}",
    sign_in_no_workspace: "You are not in a workspace yet. Create one in the browser or ask to be invited.",
    sign_in_timed_out: "The sign-in in the browser was not finished.",
    sign_in_browser: "The browser could not be opened.",
    sent: "Sent.",
    queued: "The mail will be sent as soon as you are online.",
    not_sent: "The mail could not be sent: {}",
    refused: "{} refused the message.",
    not_sent_kept: "Not sent, saved in Drafts: {}",
    no_archive: "This account has no archive folder.",
    moved: "Moved.",
    archived: "Archived.",
    trashed: "Moved to the trash.",
    deleted_forever: "Deleted forever.",
    answered: "Your answer was sent.",
    draft_saved: "Draft saved.",
    draft_discarded: "Draft discarded.",
    draft_waits: "The draft will be saved as soon as you are online.",
    too_late: "The mail has already been sent.",
    marked_spam: "Reported as spam.",
    moved_to_inbox: "Moved to the inbox.",
    no_junk: "This account has no spam folder.",
    no_inbox: "This account has no inbox.",
    added_to_calendar: "Added to your calendar.",
    removed_from_calendar: "Removed from your calendar.",
    booking_hidden: "The booking is hidden.",
    saved_to_drive: "Saved to Drive.",
    me: "me",
};

const DE: Texts = Texts {
    all_inboxes: "Alle Posteingänge",
    starred: "Markiert",
    unread: "Ungelesen",
    roles: Roles { inbox: "Posteingang", drafts: "Entwürfe", sent: "Gesendet", archive: "Archiv", junk: "Spam", trash: "Papierkorb" },
    sign_in_again: "Bitte melde dich erneut an.",
    forbidden: "Dafür fehlen dir die Rechte.",
    not_found: "Nicht gefunden.",
    too_large: "Die Datei ist zu groß.",
    offline: "Keine Verbindung zum Server.",
    sign_out_failed: "Die Abmeldung ist fehlgeschlagen. Versuche es erneut.",
    unexpected: "Unerwartete Antwort vom Server.",
    server_says: "Der Server antwortet mit {}.",
    sign_in_failed: "Die Anmeldung ist fehlgeschlagen: {}",
    sign_in_no_workspace: "Du bist noch in keinem Workspace. Lege im Browser einen an oder lass dich einladen.",
    sign_in_timed_out: "Die Anmeldung im Browser wurde nicht abgeschlossen.",
    sign_in_browser: "Der Browser ließ sich nicht öffnen.",
    sent: "Gesendet.",
    queued: "Die Mail wird gesendet, sobald du online bist.",
    not_sent: "Die Mail konnte nicht gesendet werden: {}",
    refused: "{} hat die Nachricht abgelehnt.",
    not_sent_kept: "Nicht gesendet, unter Entwürfe gespeichert: {}",
    no_archive: "Dieses Konto hat keinen Archivordner.",
    moved: "Verschoben.",
    archived: "Archiviert.",
    trashed: "In den Papierkorb verschoben.",
    deleted_forever: "Endgültig gelöscht.",
    answered: "Deine Antwort wurde gesendet.",
    draft_saved: "Entwurf gespeichert.",
    draft_discarded: "Entwurf verworfen.",
    draft_waits: "Der Entwurf wird gespeichert, sobald du online bist.",
    too_late: "Die Mail wurde bereits gesendet.",
    marked_spam: "Als Spam gemeldet.",
    moved_to_inbox: "In den Posteingang verschoben.",
    no_junk: "Dieses Konto hat keinen Spamordner.",
    no_inbox: "Dieses Konto hat keinen Posteingang.",
    added_to_calendar: "Zu deinem Kalender hinzugefügt.",
    removed_from_calendar: "Aus deinem Kalender entfernt.",
    booking_hidden: "Die Buchung ist ausgeblendet.",
    saved_to_drive: "In Drive gespeichert.",
    me: "ich",
};

const PL: Texts = Texts {
    all_inboxes: "Wszystkie skrzynki odbiorcze",
    starred: "Oznaczone gwiazdką",
    unread: "Nieprzeczytane",
    roles: Roles { inbox: "Odebrane", drafts: "Wersje robocze", sent: "Wysłane", archive: "Archiwum", junk: "Spam", trash: "Kosz" },
    sign_in_again: "Zaloguj się ponownie.",
    forbidden: "Nie masz do tego uprawnień.",
    not_found: "Nie znaleziono.",
    too_large: "Plik jest za duży.",
    offline: "Brak połączenia z serwerem.",
    sign_out_failed: "Nie udało się wylogować. Spróbuj ponownie.",
    unexpected: "Nieoczekiwana odpowiedź serwera.",
    server_says: "Serwer odpowiada kodem {}.",
    sign_in_failed: "Logowanie nie powiodło się: {}",
    sign_in_no_workspace: "Nie należysz jeszcze do żadnego workspace’u. Utwórz go w przeglądarce lub poproś o zaproszenie.",
    sign_in_timed_out: "Logowanie w przeglądarce nie zostało dokończone.",
    sign_in_browser: "Nie udało się otworzyć przeglądarki.",
    sent: "Wysłano.",
    queued: "Wiadomość zostanie wysłana, gdy będziesz online.",
    not_sent: "Nie udało się wysłać wiadomości: {}",
    refused: "Adres {} odrzucił wiadomość.",
    not_sent_kept: "Nie wysłano, zapisano w wersjach roboczych: {}",
    no_archive: "To konto nie ma folderu archiwum.",
    moved: "Przeniesiono.",
    archived: "Zarchiwizowano.",
    trashed: "Przeniesiono do kosza.",
    deleted_forever: "Usunięto na zawsze.",
    answered: "Twoja odpowiedź została wysłana.",
    draft_saved: "Zapisano wersję roboczą.",
    draft_discarded: "Odrzucono wersję roboczą.",
    draft_waits: "Wersja robocza zostanie zapisana, gdy będziesz online.",
    too_late: "Wiadomość została już wysłana.",
    marked_spam: "Zgłoszono jako spam.",
    moved_to_inbox: "Przeniesiono do skrzynki odbiorczej.",
    no_junk: "To konto nie ma folderu spamu.",
    no_inbox: "To konto nie ma skrzynki odbiorczej.",
    added_to_calendar: "Dodano do kalendarza.",
    removed_from_calendar: "Usunięto z kalendarza.",
    booking_hidden: "Rezerwacja jest ukryta.",
    saved_to_drive: "Zapisano na Dysku.",
    me: "ja",
};

const NB: Texts = Texts {
    all_inboxes: "Alle innbokser",
    starred: "Stjernemerket",
    unread: "Uleste",
    roles: Roles { inbox: "Innboks", drafts: "Utkast", sent: "Sendt", archive: "Arkiv", junk: "Søppelpost", trash: "Papirkurv" },
    sign_in_again: "Logg inn på nytt.",
    forbidden: "Du har ikke tillatelse til dette.",
    not_found: "Ikke funnet.",
    too_large: "Filen er for stor.",
    offline: "Ingen forbindelse til serveren.",
    sign_out_failed: "Kunne ikke logge ut. Prøv igjen.",
    unexpected: "Uventet svar fra serveren.",
    server_says: "Serveren svarer med {}.",
    sign_in_failed: "Innloggingen mislyktes: {}",
    sign_in_no_workspace: "Du er ikke med i et arbeidsområde ennå. Opprett et i nettleseren eller be om en invitasjon.",
    sign_in_timed_out: "Innloggingen i nettleseren ble ikke fullført.",
    sign_in_browser: "Nettleseren kunne ikke åpnes.",
    sent: "Sendt.",
    queued: "E-posten sendes så snart du er på nett.",
    not_sent: "E-posten kunne ikke sendes: {}",
    refused: "{} avviste meldingen.",
    not_sent_kept: "Ikke sendt, lagret i Utkast: {}",
    no_archive: "Denne kontoen har ingen arkivmappe.",
    moved: "Flyttet.",
    archived: "Arkivert.",
    trashed: "Flyttet til papirkurven.",
    deleted_forever: "Slettet for godt.",
    answered: "Svaret ditt ble sendt.",
    draft_saved: "Utkast lagret.",
    draft_discarded: "Utkast forkastet.",
    draft_waits: "Utkastet lagres så snart du er på nett.",
    too_late: "E-posten er allerede sendt.",
    marked_spam: "Rapportert som søppelpost.",
    moved_to_inbox: "Flyttet til innboksen.",
    no_junk: "Denne kontoen har ingen søppelpostmappe.",
    no_inbox: "Denne kontoen har ingen innboks.",
    added_to_calendar: "Lagt til i kalenderen din.",
    removed_from_calendar: "Fjernet fra kalenderen din.",
    booking_hidden: "Bestillingen er skjult.",
    saved_to_drive: "Lagret i Drive.",
    me: "meg",
};

pub fn t() -> &'static Texts {
    match current() {
        Lang::En => &EN,
        Lang::De => &DE,
        Lang::Pl => &PL,
        Lang::Nb => &NB,
    }
}

/// A folder's name: its role's, in the person's language, when the server named one.
pub fn folder_name(role: FolderRole, name: &str) -> String {
    let r = &t().roles;
    match role {
        FolderRole::Inbox => r.inbox,
        FolderRole::Drafts => r.drafts,
        FolderRole::Sent => r.sent,
        FolderRole::Archive => r.archive,
        FolderRole::Junk => r.junk,
        FolderRole::Trash => r.trash,
        FolderRole::Other => name,
    }
    .to_string()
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
        assert_eq!(Lang::of("no"), Lang::Nb);
        assert_eq!(Lang::of("pl"), Lang::Pl);
        assert_eq!(Lang::of("fr"), Lang::En);
    }

    #[test]
    fn every_text_keeps_its_place() {
        for texts in [&EN, &DE, &PL, &NB] {
            for text in [texts.server_says, texts.sign_in_failed, texts.not_sent, texts.not_sent_kept, texts.refused] {
                assert_eq!(text.matches("{}").count(), 1, "{text}");
            }
        }
    }
}
