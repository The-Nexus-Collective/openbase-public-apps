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
    select(Lang::of(tag));
}

pub fn select(lang: Lang) {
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
    pub unexpected: &'static str,
    pub server_says: &'static str,
    pub sign_in_failed: &'static str,
    pub sign_in_no_workspace: &'static str,
    pub sign_in_timed_out: &'static str,
    pub sign_in_browser: &'static str,
    pub sign_out_failed: &'static str,
    pub created: &'static str,
    pub not_created: &'static str,
    pub changed: &'static str,
    pub not_changed: &'static str,
    pub removed: &'static str,
    pub not_removed: &'static str,
    pub ended: &'static str,
    pub not_ended: &'static str,
    pub new_link: &'static str,
    pub not_new_link: &'static str,
    pub answered: &'static str,
    pub not_answered: &'static str,
    pub declined: &'static str,
    pub demo_title: &'static str,
    pub demo_mic: &'static str,
    pub demo_speaker: &'static str,
    pub demo_reply: &'static str,
    pub demo_caption: &'static str,
    pub demo_screen: &'static str,
    pub demo_sheet: &'static str,
    pub demo_slides: &'static str,
    pub bad_code: &'static str,
    pub error_network: &'static str,
    pub phone: &'static str,
    pub guest: &'static str,
    pub meeting_ended_for_all: &'static str,
    pub meeting_removed: &'static str,
    pub meeting_elsewhere: &'static str,
    pub meeting_lost: &'static str,
    pub meeting_forbidden: &'static str,
    pub meeting_gone: &'static str,
    pub meeting_cannot_open: &'static str,
    pub meeting_busy: &'static str,
    pub meeting_browser_unsupported: &'static str,
    pub meeting_browser_not_found: &'static str,
    pub meeting_not_joined: &'static str,
    pub meeting_no_guest_link: &'static str,
    pub removed_cancelled: &'static str,
    pub restored: &'static str,
    pub not_restored: &'static str,
    pub invited: &'static str,
    pub not_invited: &'static str,
    pub uninvited: &'static str,
    pub no_phone_line: &'static str,
    pub mailed: &'static str,
    pub bad_address: &'static str,
    pub too_many_addresses: &'static str,
    pub planned: &'static str,
    pub planned_invited: &'static str,
    pub plan_needs_title: &'static str,
    pub plan_ends_first: &'static str,
}

const EN: Texts = Texts {
    demo_title: "Meeting",
    demo_mic: "MacBook Pro microphone",
    demo_speaker: "MacBook Pro speakers",
    demo_screen: "Screen 1",
    demo_sheet: "Quarterly plan.xlsx",
    demo_slides: "Roadmap – Presentation",
    sign_in_again: "Please sign in again.",
    forbidden: "You do not have permission for this.",
    not_found: "Not found.",
    too_large: "Too large.",
    offline: "No connection to the server.",
    unexpected: "Unexpected answer from the server.",
    server_says: "The server answers with {}.",
    sign_in_failed: "The sign-in failed: {}",
    sign_in_no_workspace: "You are not in a workspace yet. Create one in the browser or ask to be invited.",
    sign_in_timed_out: "The sign-in in the browser was not finished.",
    sign_in_browser: "The browser could not be opened.",
    sign_out_failed: "Couldn’t sign out. Try again.",
    created: "Meeting created.",
    not_created: "The meeting was not created: {}",
    changed: "Saved.",
    not_changed: "Not saved: {}",
    removed: "Meeting deleted.",
    not_removed: "The meeting was not deleted: {}",
    ended: "The meeting was ended for everyone.",
    not_ended: "The meeting was not ended: {}",
    new_link: "New guest link made; the old one no longer works.",
    not_new_link: "No new guest link: {}",
    answered: "Done.",
    not_answered: "Not done: {}",
    declined: "A host declined your request to join.",
    demo_reply: "Sounds good, let’s do that.",
    demo_caption: "The new screens are ready for review.",
    bad_code: "This is not a meeting code. It looks like abc-defg-hij.",
    error_network: "No connection to the server.",
    phone: "Phone",
    guest: "Guest",
    meeting_ended_for_all: "The meeting was ended for everyone.",
    meeting_removed: "You were removed from the meeting.",
    meeting_elsewhere: "You are in this meeting on another device.",
    meeting_lost: "The connection was lost.",
    meeting_forbidden: "You may not join this meeting.",
    meeting_gone: "You are no longer in this meeting.",
    meeting_cannot_open: "This meeting cannot be opened here.",
    meeting_busy: "You’re in a meeting. Leave it to join another one.",
    meeting_browser_unsupported: "The workspace's meeting app does not let Meet join the call (409 unsupported), so the meeting opens in the browser.",
    meeting_browser_not_found: "The server found no meeting service for this meeting (404), so the meeting opens in the browser.",
    meeting_not_joined: "Could not join the meeting.",
    meeting_no_guest_link: "No guest link.",
    removed_cancelled: "Meeting deleted and cancelled in the calendar.",
    restored: "The meeting is back, with a new guest link.",
    not_restored: "The meeting was not brought back: {}",
    invited: "Invited.",
    not_invited: "Not invited: {}",
    uninvited: "Invitation removed.",
    no_phone_line: "This workspace has no phone line.",
    mailed: "Invitation sent to {}.",
    bad_address: "{} is not an email address.",
    too_many_addresses: "Enter 1 to {} email addresses.",
    planned: "Meeting added to your calendar.",
    planned_invited: "Meeting scheduled; invitations are on their way.",
    plan_needs_title: "Give the meeting a title.",
    plan_ends_first: "The end is before the start.",
};

const DE: Texts = Texts {
    demo_title: "Besprechung",
    demo_mic: "MacBook Pro-Mikrofon",
    demo_speaker: "MacBook Pro-Lautsprecher",
    demo_screen: "Bildschirm 1",
    demo_sheet: "Quartalsplan.xlsx",
    demo_slides: "Roadmap – Präsentation",
    sign_in_again: "Bitte melde dich erneut an.",
    forbidden: "Dafür fehlen dir die Rechte.",
    not_found: "Nicht gefunden.",
    too_large: "Zu groß.",
    offline: "Keine Verbindung zum Server.",
    unexpected: "Unerwartete Antwort vom Server.",
    server_says: "Der Server antwortet mit {}.",
    sign_in_failed: "Die Anmeldung ist fehlgeschlagen: {}",
    sign_in_no_workspace: "Du bist noch in keinem Workspace. Lege im Browser einen an oder lass dich einladen.",
    sign_in_timed_out: "Die Anmeldung im Browser wurde nicht abgeschlossen.",
    sign_in_browser: "Der Browser ließ sich nicht öffnen.",
    sign_out_failed: "Die Abmeldung ist fehlgeschlagen. Versuche es erneut.",
    created: "Besprechung erstellt.",
    not_created: "Die Besprechung wurde nicht erstellt: {}",
    changed: "Gespeichert.",
    not_changed: "Nicht gespeichert: {}",
    removed: "Besprechung gelöscht.",
    not_removed: "Die Besprechung wurde nicht gelöscht: {}",
    ended: "Die Besprechung wurde für alle beendet.",
    not_ended: "Die Besprechung wurde nicht beendet: {}",
    new_link: "Neuer Gastlink erstellt; der alte gilt nicht mehr.",
    not_new_link: "Kein neuer Gastlink: {}",
    answered: "Erledigt.",
    not_answered: "Nicht erledigt: {}",
    declined: "Ein Host hat deine Anfrage abgelehnt.",
    demo_reply: "Klingt gut, machen wir so.",
    demo_caption: "Die neuen Ansichten sind bereit zur Prüfung.",
    bad_code: "Das ist kein Besprechungscode. Er sieht so aus: abc-defg-hij.",
    error_network: "Keine Verbindung zum Server.",
    phone: "Telefon",
    guest: "Gast",
    meeting_ended_for_all: "Die Besprechung wurde für alle beendet.",
    meeting_removed: "Du wurdest aus der Besprechung entfernt.",
    meeting_elsewhere: "Du bist auf einem anderen Gerät in dieser Besprechung.",
    meeting_lost: "Die Verbindung ist abgebrochen.",
    meeting_forbidden: "Du darfst an dieser Besprechung nicht teilnehmen.",
    meeting_gone: "Du bist nicht mehr in dieser Besprechung.",
    meeting_cannot_open: "Diese Besprechung lässt sich hier nicht öffnen.",
    meeting_busy: "Du bist in einer Besprechung. Verlasse sie, um einer anderen beizutreten.",
    meeting_browser_unsupported: "Die Besprechungs-App des Workspaces lässt Meet nicht beitreten (409 unsupported), daher öffnet sich die Besprechung im Browser.",
    meeting_browser_not_found: "Der Server hat für diese Besprechung keinen Besprechungsdienst gefunden (404), daher öffnet sich die Besprechung im Browser.",
    meeting_not_joined: "Der Besprechung konnte nicht beigetreten werden.",
    meeting_no_guest_link: "Kein Gastlink.",
    removed_cancelled: "Meeting gelöscht und im Kalender abgesagt.",
    restored: "Das Meeting ist wieder da, mit einem neuen Gastlink.",
    not_restored: "Das Meeting wurde nicht wiederhergestellt: {}",
    invited: "Eingeladen.",
    not_invited: "Nicht eingeladen: {}",
    uninvited: "Einladung entfernt.",
    no_phone_line: "Für diesen Workspace ist keine Telefonleitung eingerichtet.",
    mailed: "Einladung an {} gesendet.",
    bad_address: "{} ist keine E-Mail-Adresse.",
    too_many_addresses: "Gib 1 bis {} E-Mail-Adressen ein.",
    planned: "Meeting im Kalender eingetragen.",
    planned_invited: "Meeting geplant; Einladungen sind unterwegs.",
    plan_needs_title: "Gib dem Meeting einen Titel.",
    plan_ends_first: "Das Ende liegt vor dem Beginn.",
};

const PL: Texts = Texts {
    demo_title: "Spotkanie",
    demo_mic: "Mikrofon MacBooka Pro",
    demo_speaker: "Głośniki MacBooka Pro",
    demo_screen: "Ekran 1",
    demo_sheet: "Plan kwartalny.xlsx",
    demo_slides: "Plan rozwoju – prezentacja",
    sign_in_again: "Zaloguj się ponownie.",
    forbidden: "Nie masz do tego uprawnień.",
    not_found: "Nie znaleziono.",
    too_large: "Za duże.",
    offline: "Brak połączenia z serwerem.",
    unexpected: "Nieoczekiwana odpowiedź serwera.",
    server_says: "Serwer odpowiada kodem {}.",
    sign_in_failed: "Logowanie nie powiodło się: {}",
    sign_in_no_workspace: "Nie należysz jeszcze do żadnego obszaru roboczego. Utwórz go w przeglądarce lub poproś o zaproszenie.",
    sign_in_timed_out: "Logowanie w przeglądarce nie zostało dokończone.",
    sign_in_browser: "Nie udało się otworzyć przeglądarki.",
    sign_out_failed: "Nie udało się wylogować. Spróbuj ponownie.",
    created: "Utworzono spotkanie.",
    not_created: "Nie utworzono spotkania: {}",
    changed: "Zapisano.",
    not_changed: "Nie zapisano: {}",
    removed: "Usunięto spotkanie.",
    not_removed: "Nie usunięto spotkania: {}",
    ended: "Spotkanie zostało zakończone dla wszystkich.",
    not_ended: "Nie zakończono spotkania: {}",
    new_link: "Utworzono nowy link dla gości; stary już nie działa.",
    not_new_link: "Brak nowego linku dla gości: {}",
    answered: "Gotowe.",
    not_answered: "Nie wykonano: {}",
    declined: "Gospodarz odrzucił twoją prośbę o dołączenie.",
    demo_reply: "Brzmi dobrze, zróbmy tak.",
    demo_caption: "Nowe ekrany są gotowe do sprawdzenia.",
    bad_code: "To nie jest kod spotkania. Wygląda tak: abc-defg-hij.",
    error_network: "Brak połączenia z serwerem.",
    phone: "Telefon",
    guest: "Gość",
    meeting_ended_for_all: "Spotkanie zostało zakończone dla wszystkich.",
    meeting_removed: "Usunięto cię ze spotkania.",
    meeting_elsewhere: "Jesteś w tym spotkaniu na innym urządzeniu.",
    meeting_lost: "Połączenie zostało przerwane.",
    meeting_forbidden: "Nie możesz dołączyć do tego spotkania.",
    meeting_gone: "Nie jesteś już w tym spotkaniu.",
    meeting_cannot_open: "Tego spotkania nie można tu otworzyć.",
    meeting_busy: "Jesteś na spotkaniu. Opuść je, aby dołączyć do innego.",
    meeting_browser_unsupported: "Aplikacja spotkań w tym obszarze roboczym nie pozwala Meet dołączyć do rozmowy (409 unsupported), więc spotkanie otwiera się w przeglądarce.",
    meeting_browser_not_found: "Serwer nie znalazł usługi spotkań dla tego spotkania (404), więc spotkanie otwiera się w przeglądarce.",
    meeting_not_joined: "Nie udało się dołączyć do spotkania.",
    meeting_no_guest_link: "Brak linku dla gości.",
    removed_cancelled: "Usunięto spotkanie i odwołano je w kalendarzu.",
    restored: "Spotkanie zostało przywrócone, z nowym linkiem dla gości.",
    not_restored: "Nie przywrócono spotkania: {}",
    invited: "Zaproszono.",
    not_invited: "Nie zaproszono: {}",
    uninvited: "Usunięto zaproszenie.",
    no_phone_line: "Ten obszar roboczy nie ma linii telefonicznej.",
    mailed: "Wysłano zaproszenie do {}.",
    bad_address: "{} nie jest adresem e-mail.",
    too_many_addresses: "Podaj od 1 do {} adresów e-mail.",
    planned: "Dodano spotkanie do twojego kalendarza.",
    planned_invited: "Zaplanowano spotkanie; zaproszenia są wysyłane.",
    plan_needs_title: "Nadaj spotkaniu tytuł.",
    plan_ends_first: "Koniec jest przed początkiem.",
};

const NB: Texts = Texts {
    demo_title: "Møte",
    demo_mic: "MacBook Pro-mikrofon",
    demo_speaker: "MacBook Pro-høyttalere",
    demo_screen: "Skjerm 1",
    demo_sheet: "Kvartalsplan.xlsx",
    demo_slides: "Veikart – presentasjon",
    sign_in_again: "Logg inn på nytt.",
    forbidden: "Du har ikke tillatelse til dette.",
    not_found: "Ikke funnet.",
    too_large: "For stort.",
    offline: "Ingen forbindelse til serveren.",
    unexpected: "Uventet svar fra serveren.",
    server_says: "Serveren svarer med {}.",
    sign_in_failed: "Innloggingen mislyktes: {}",
    sign_in_no_workspace: "Du er ikke med i et arbeidsområde ennå. Opprett et i nettleseren eller be om en invitasjon.",
    sign_in_timed_out: "Innloggingen i nettleseren ble ikke fullført.",
    sign_in_browser: "Nettleseren kunne ikke åpnes.",
    sign_out_failed: "Kunne ikke logge ut. Prøv igjen.",
    created: "Møtet er opprettet.",
    not_created: "Møtet ble ikke opprettet: {}",
    changed: "Lagret.",
    not_changed: "Ikke lagret: {}",
    removed: "Møtet er slettet.",
    not_removed: "Møtet ble ikke slettet: {}",
    ended: "Møtet ble avsluttet for alle.",
    not_ended: "Møtet ble ikke avsluttet: {}",
    new_link: "Ny gjestelenke laget; den gamle virker ikke lenger.",
    not_new_link: "Ingen ny gjestelenke: {}",
    answered: "Ferdig.",
    not_answered: "Ikke utført: {}",
    declined: "En vert avslo forespørselen din om å bli med.",
    demo_reply: "Det høres bra ut. Da gjør vi det.",
    demo_caption: "De nye skjermbildene er klare til gjennomgang.",
    bad_code: "Dette er ikke en møtekode. Den ser slik ut: abc-defg-hij.",
    error_network: "Ingen forbindelse med serveren.",
    phone: "Telefon",
    guest: "Gjest",
    meeting_ended_for_all: "Møtet ble avsluttet for alle.",
    meeting_removed: "Du ble fjernet fra møtet.",
    meeting_elsewhere: "Du er med i dette møtet på en annen enhet.",
    meeting_lost: "Forbindelsen ble brutt.",
    meeting_forbidden: "Du har ikke tilgang til dette møtet.",
    meeting_gone: "Du er ikke lenger med i dette møtet.",
    meeting_cannot_open: "Dette møtet kan ikke åpnes her.",
    meeting_busy: "Du er i et møte. Forlat det for å bli med i et annet.",
    meeting_browser_unsupported: "Møteappen i arbeidsområdet lar ikke Meet bli med i samtalen (409 unsupported), så møtet åpnes i nettleseren.",
    meeting_browser_not_found: "Serveren fant ingen møtetjeneste for dette møtet (404), så møtet åpnes i nettleseren.",
    meeting_not_joined: "Kunne ikke bli med i møtet.",
    meeting_no_guest_link: "Ingen gjestelenke.",
    removed_cancelled: "Møtet er slettet og avlyst i kalenderen.",
    restored: "Møtet er tilbake, med en ny gjestelenke.",
    not_restored: "Møtet ble ikke hentet tilbake: {}",
    invited: "Invitert.",
    not_invited: "Ikke invitert: {}",
    uninvited: "Invitasjonen er fjernet.",
    no_phone_line: "Dette arbeidsområdet har ingen telefonlinje.",
    mailed: "Invitasjon sendt til {}.",
    bad_address: "{} er ikke en e-postadresse.",
    too_many_addresses: "Skriv inn 1 til {} e-postadresser.",
    planned: "Møtet er lagt til i kalenderen din.",
    planned_invited: "Møtet er planlagt; invitasjonene er på vei.",
    plan_needs_title: "Gi møtet en tittel.",
    plan_ends_first: "Slutten er før starten.",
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
                texts.not_created,
                texts.not_changed,
                texts.not_removed,
                texts.not_ended,
                texts.not_new_link,
                texts.not_answered,
            ] {
                assert_eq!(text.matches("{}").count(), 1, "{text}");
            }
        }
    }
}
