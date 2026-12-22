//! The language of the engine's own words: dates, notices, errors, placeholders. The program
//! sets it once, before the engine starts, to the language its own screens resolved to, so both
//! speak the same one. Without it the engine speaks English.

use std::sync::atomic::{AtomicU8, Ordering};

use openbase_desktop::ApiError;
use openbase_desktop::signin::SignInError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lang {
    En,
    De,
    Pl,
    Nb,
}

/// The tests use the German sample workspace.
static CURRENT: AtomicU8 = AtomicU8::new(if cfg!(test) { 1 } else { 0 });

impl Lang {
    const ALL: [Lang; 4] = [Lang::En, Lang::De, Lang::Pl, Lang::Nb];

    /// A language tag as the system gives it ("de-DE", "nb_NO", "pl"); Norwegian without a
    /// written standard reads as Bokmål, anything unknown as English.
    pub fn of(tag: &str) -> Lang {
        let primary = tag.split(['-', '_']).next().unwrap_or_default().to_ascii_lowercase();
        match primary.as_str() {
            "de" => Lang::De,
            "pl" => Lang::Pl,
            "nb" | "no" | "nn" => Lang::Nb,
            _ => Lang::En,
        }
    }

    pub fn texts(self) -> &'static Texts {
        match self {
            Lang::En => &EN,
            Lang::De => &DE,
            Lang::Pl => &PL,
            Lang::Nb => &NB,
        }
    }
}

pub fn set(tag: &str) {
    let lang = Lang::of(tag);
    let at = Lang::ALL.iter().position(|l| *l == lang).unwrap_or_default();
    CURRENT.store(at as u8, Ordering::Relaxed);
}

pub fn current() -> Lang {
    Lang::ALL.get(CURRENT.load(Ordering::Relaxed) as usize).copied().unwrap_or(Lang::En)
}

/// The words of the current language.
pub fn t() -> &'static Texts {
    current().texts()
}

pub fn plural(lang: Lang, n: u32) -> &'static str {
    if n == 1 {
        return "one";
    }
    let (ones, tens) = (n % 10, n % 100);
    if lang == Lang::Pl && (2..=4).contains(&ones) && !(12..=14).contains(&tens) { "few" } else { "other" }
}

/// A text with its `{name}` places filled.
pub fn fill(template: &str, values: &[(&str, &str)]) -> String {
    values.iter().fold(template.to_string(), |text, (name, value)| text.replace(&format!("{{{name}}}"), value))
}

/// An error of the platform as the person reads it: the server's own message when it gave one.
pub fn error(e: &ApiError) -> String {
    let t = t();
    match e {
        ApiError::Status(_, msg) if !msg.is_empty() => msg.clone(),
        ApiError::Status(code, _) => fill(t.error_status, &[("code", &code.to_string())]),
        ApiError::Unauthorized => t.error_unauthorized.into(),
        ApiError::Forbidden => t.error_forbidden.into(),
        ApiError::NotFound => t.error_not_found.into(),
        ApiError::TooLarge => t.file_too_large.into(),
        ApiError::Locked => t.error_locked.into(),
        ApiError::Network(_) => t.error_network.into(),
        ApiError::Invalid(_) => t.error_invalid.into(),
    }
}

/// A sign-in that did not finish, as the person reads it.
pub fn sign_in_error(e: &SignInError) -> String {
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
            t.sign_in_failed.into()
        }
    }
}

pub struct Texts {
    pub today: &'static str,
    pub yesterday: &'static str,
    pub weekdays: [&'static str; 7],
    pub months: [&'static str; 12],
    /// A day of this year, with `{weekday}`, `{day}` and `{month}`.
    pub date: &'static str,
    /// A day of another year, also with `{year}`.
    pub date_with_year: &'static str,
    /// A day and its time, with `{day}` (a date label) and `{time}`.
    pub day_and_time: &'static str,
    pub you: &'static str,
    /// How someone is reachable, on their profile.
    pub online: &'static str,
    pub away: &'static str,
    pub busy: &'static str,
    pub offline: &'static str,
    /// The person's own status: when it ends, with `{time}` (a time, or a day and a time);
    /// `tomorrow` stands in that day, in the middle of the sentence.
    pub status_until: &'static str,
    pub tomorrow: &'static str,
    /// The ends offered when the person sets their status.
    pub status_for_hour: &'static str,
    pub status_for_today: &'static str,
    pub status_for_week: &'static str,
    pub status_for_ever: &'static str,
    pub status_for_half_hour: &'static str,
    /// The statuses offered to pick from, in the order of [`crate::status_suggestions`].
    pub status_suggestions: [&'static str; 6],
    pub status_in_past: &'static str,
    /// What `@channel` and `@here` do, offered after `@` in a channel.
    pub notifies_everyone: &'static str,
    pub notifies_online: &'static str,
    /// Someone's role in the workspace, on their profile.
    pub last_admin: &'static str,
    pub meeting_title: &'static str,
    pub admin: &'static str,
    pub manager: &'static str,
    pub member: &'static str,
    /// Two names, with `{a}` and `{b}`.
    pub two_names: &'static str,
    pub three_names: &'static str,
    /// Two names and how many more, with `{a}`, `{b}` and `{n}`.
    pub names_and_more: &'static str,
    pub starred: &'static str,
    pub channels: &'static str,
    pub direct: &'static str,
    pub typing_one: &'static str,
    pub typing_few: &'static str,
    pub typing_many: &'static str,
    pub last_reply_at: &'static str,
    pub last_reply_on: &'static str,
    pub thread: &'static str,
    pub reply_placeholder: &'static str,
    pub message_to: &'static str,
    pub file: &'static str,
    pub file_cannot_go: &'static str,
    pub file_not_attached: &'static str,
    pub file_not_uploaded: &'static str,
    pub file_not_opened: &'static str,
    pub file_not_saved: &'static str,
    pub file_over_limit: &'static str,
    pub file_too_large: &'static str,
    pub file_not_accepted: &'static str,
    pub signed_out: &'static str,
    pub not_installed: &'static str,
    pub assistant: &'static str,
    pub new_chat: &'static str,
    pub ask_about: &'static str,
    pub assistant_too_many_steps: &'static str,
    pub assistant_busy: &'static str,
    /// Said once a message was reported to the workspace admins.
    pub reported: &'static str,
    pub added_to_saved: &'static str,
    pub removed_from_saved: &'static str,
    pub ai_consent_title: &'static str,
    /// What goes to the AI, and to whom; `{name}` is the assistant's name.
    pub ai_consent_text: &'static str,
    pub ai_consent_yes: &'static str,
    pub ai_consent_no: &'static str,
    pub done: &'static str,
    pub rejected: &'static str,
    pub failed: &'static str,
    pub change_gone: &'static str,
    pub sign_in_no_workspace: &'static str,
    pub sign_in_timed_out: &'static str,
    pub sign_in_browser: &'static str,
    pub sign_in_failed: &'static str,
    pub error_unauthorized: &'static str,
    pub error_forbidden: &'static str,
    pub error_not_found: &'static str,
    pub error_locked: &'static str,
    pub error_status: &'static str,
    pub error_network: &'static str,
    pub sign_out_failed: &'static str,
    pub channel_taken: &'static str,
    pub error_invalid: &'static str,
    /// The button that dismisses a question or form of a Slack app that names none.
    pub cancel: &'static str,
    pub close: &'static str,
    pub meeting_ended_for_all: &'static str,
    pub meeting_removed: &'static str,
    pub meeting_elsewhere: &'static str,
    pub meeting_lost: &'static str,
    pub meeting_forbidden: &'static str,
    pub meeting_gone: &'static str,
    pub meeting_cannot_open: &'static str,
    /// Why the meeting opens in the browser: the holder answers that it has no `join`,
    pub meeting_browser_unsupported: &'static str,
    /// the server answered 404 (no meeting service, or nothing to join),
    pub meeting_browser_not_found: &'static str,
    /// or this build of the program runs no meetings.
    pub meeting_browser_no_media: &'static str,
    pub meeting_not_joined: &'static str,
    pub meeting_no_guest_link: &'static str,
    pub meeting_with: &'static str,
    pub meeting_in: &'static str,
    pub meeting_started: &'static str,
    pub phone: &'static str,
    pub guest: &'static str,
}

static EN: Texts = Texts {
    today: "Today",
    yesterday: "Yesterday",
    weekdays: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    date: "{weekday}, {month} {day}",
    date_with_year: "{weekday}, {month} {day}, {year}",
    day_and_time: "{day}, {time}",
    last_admin: "Make another member an admin before leaving this channel.",
    meeting_title: "Meeting",
    you: "You",
    online: "Online",
    away: "Away",
    busy: "Busy",
    offline: "Offline",
    status_until: "until {time}",
    tomorrow: "tomorrow",
    status_for_hour: "For 1 hour",
    status_for_today: "Today",
    status_for_week: "This week",
    status_for_ever: "Until I change it",
    status_for_half_hour: "For 30 minutes",
    status_suggestions: ["In a meeting", "Commuting", "Out for lunch", "Out sick", "Working remotely", "On holiday"],
    status_in_past: "Choose a time that is still ahead.",
    notifies_everyone: "Notifies everyone in the channel",
    notifies_online: "Notifies everyone online right now",
    admin: "Admin",
    manager: "Manager",
    member: "Member",
    two_names: "{a} and {b}",
    three_names: "{a}, {b} and {c}",
    names_and_more: "{a}, {b} and {n} more",
    starred: "Starred",
    channels: "Channels",
    direct: "Direct messages",
    typing_one: "{name} is typing …",
    typing_few: "{names} are typing …",
    typing_many: "Several people are typing …",
    last_reply_at: "Last reply at {time}",
    last_reply_on: "Last reply: {day}",
    thread: "Thread",
    reply_placeholder: "Reply …",
    message_to: "Message {name}",
    file: "File",
    file_cannot_go: "“{name}” cannot be sent. Remove the file and the message goes.",
    file_not_attached: "“{name}” could not be attached.",
    file_not_uploaded: "“{name}” could not be uploaded.",
    file_not_opened: "The file could not be opened: {error}",
    file_not_saved: "The file could not be saved: {error}",
    file_over_limit: "Larger than 1 GB",
    file_too_large: "The file is too large.",
    file_not_accepted: "The file was not accepted ({status}).",
    signed_out: "Your sign-in has expired.",
    not_installed: "Teams is not installed in this workspace. An admin can install it from the store.",
    assistant: "Assistant",
    new_chat: "New chat",
    ask_about: "Ask {name} about {conversation} …",
    assistant_too_many_steps: "The assistant needed too many steps and stopped.",
    assistant_busy: "The assistant is working on something else in this chat right now.",
    reported: "Reported. Your workspace's admins will look at it.",
    added_to_saved: "Added to Saved",
    removed_from_saved: "Removed from Saved",
    ai_consent_title: "Send to the AI?",
    ai_consent_text: "{name} is an AI. To answer you, what you write to it is sent to Anthropic's Claude through OpenRouter, and beside a conversation also its newest messages, including those of others. Nothing is used for advertising or tracking.",
    ai_consent_yes: "Turn on",
    ai_consent_no: "Not now",
    done: "Done.",
    rejected: "Declined.",
    failed: "That did not work.",
    change_gone: "This change no longer exists.",
    sign_in_no_workspace: "You are not in a workspace yet. Create one in the browser or ask to be invited.",
    sign_in_timed_out: "The sign-in in the browser was not completed.",
    sign_in_browser: "The browser could not be opened.",
    sign_in_failed: "The sign-in failed.",
    error_unauthorized: "Please sign in again.",
    error_forbidden: "You do not have permission for that.",
    error_not_found: "Not found.",
    error_locked: "Someone else is editing the file right now.",
    error_status: "The server answered with {code}.",
    error_network: "No connection to the server.",
    sign_out_failed: "Couldn’t sign out. Try again.",
    channel_taken: "A channel with this name already exists.",
    error_invalid: "Unexpected answer from the server.",
    cancel: "Cancel",
    close: "Close",
    meeting_ended_for_all: "The meeting was ended for everyone.",
    meeting_removed: "You were removed from the meeting.",
    meeting_elsewhere: "You are in this meeting on another device.",
    meeting_lost: "The connection was lost.",
    meeting_forbidden: "You may not join this meeting.",
    meeting_gone: "You are no longer in this meeting.",
    meeting_cannot_open: "This meeting cannot be opened here.",
    meeting_browser_unsupported: "The workspace's meeting app does not let Teams join the call (409 unsupported), so the meeting opens in the browser.",
    meeting_browser_not_found: "The server found no meeting service for this meeting (404), so the meeting opens in the browser.",
    meeting_browser_no_media: "This version of Teams cannot hold meetings, so the meeting opens in the browser.",
    meeting_not_joined: "Could not join the meeting.",
    meeting_no_guest_link: "No guest link.",
    meeting_with: "Meeting with {name}",
    meeting_in: "Meeting in {channel}",
    meeting_started: "{name} started a meeting: {text}",
    phone: "Phone",
    guest: "Guest",
};

static DE: Texts = Texts {
    today: "Heute",
    yesterday: "Gestern",
    weekdays: ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"],
    months: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"],
    date: "{weekday}, {day}. {month}",
    date_with_year: "{weekday}, {day}. {month} {year}",
    day_and_time: "{day}, {time} Uhr",
    last_admin: "Ernenne vor dem Verlassen ein anderes Mitglied zum Admin.",
    meeting_title: "Besprechung",
    you: "Du",
    online: "Online",
    away: "Abwesend",
    busy: "Beschäftigt",
    offline: "Offline",
    status_until: "bis {time}",
    tomorrow: "morgen",
    status_for_hour: "1 Stunde",
    status_for_today: "Heute",
    status_for_week: "Diese Woche",
    status_for_ever: "Bis ich ihn ändere",
    status_for_half_hour: "30 Minuten",
    status_suggestions: ["Im Meeting", "Unterwegs", "Mittagspause", "Krank", "Im Homeoffice", "Im Urlaub"],
    status_in_past: "Wähle eine Zeit, die noch kommt.",
    notifies_everyone: "Benachrichtigt alle im Kanal",
    notifies_online: "Benachrichtigt alle, die gerade online sind",
    admin: "Admin",
    manager: "Manager",
    member: "Mitglied",
    two_names: "{a} und {b}",
    three_names: "{a}, {b} und {c}",
    names_and_more: "{a}, {b} und {n} weitere",
    starred: "Markiert",
    channels: "Kanäle",
    direct: "Direktnachrichten",
    typing_one: "{name} schreibt …",
    typing_few: "{names} schreiben …",
    typing_many: "Mehrere Personen schreiben …",
    last_reply_at: "Letzte Antwort um {time}",
    last_reply_on: "Letzte Antwort {day}",
    thread: "Thread",
    reply_placeholder: "Antworten …",
    message_to: "Nachricht an {name}",
    file: "Datei",
    file_cannot_go: "„{name}“ kann nicht mitgehen. Nimm die Datei heraus, dann geht die Nachricht.",
    file_not_attached: "„{name}“ ließ sich nicht anhängen.",
    file_not_uploaded: "„{name}“ ließ sich nicht hochladen.",
    file_not_opened: "Die Datei ließ sich nicht öffnen: {error}",
    file_not_saved: "Die Datei ließ sich nicht sichern: {error}",
    file_over_limit: "Größer als 1 GB",
    file_too_large: "Die Datei ist zu groß.",
    file_not_accepted: "Die Datei wurde nicht angenommen ({status}).",
    signed_out: "Die Anmeldung ist abgelaufen.",
    not_installed: "Teams ist in diesem Workspace nicht installiert. Eine Admin-Person kann es im Store installieren.",
    assistant: "Assistent",
    new_chat: "Neuer Chat",
    ask_about: "Frag {name} zu {conversation} …",
    assistant_too_many_steps: "Der Assistent hat zu viele Schritte gebraucht und aufgehört.",
    assistant_busy: "Der Assistent arbeitet in diesem Chat gerade an etwas anderem.",
    reported: "Gemeldet. Die Admins deines Workspace kümmern sich darum.",
    added_to_saved: "Zu Gespeichert hinzugefügt",
    removed_from_saved: "Aus Gespeichert entfernt",
    ai_consent_title: "An die KI senden?",
    ai_consent_text: "{name} ist eine KI. Damit sie dir antwortet, geht, was du ihr schreibst, über OpenRouter an Claude von Anthropic, und neben einer Unterhaltung auch deren neueste Nachrichten, auch die von anderen. Nichts davon wird für Werbung oder Tracking verwendet.",
    ai_consent_yes: "Einschalten",
    ai_consent_no: "Nicht jetzt",
    done: "Erledigt.",
    rejected: "Abgelehnt.",
    failed: "Das hat nicht geklappt.",
    change_gone: "Diese Änderung gibt es nicht mehr.",
    sign_in_no_workspace: "Du bist noch in keinem Workspace. Lege im Browser einen an oder lass dich einladen.",
    sign_in_timed_out: "Die Anmeldung im Browser wurde nicht abgeschlossen.",
    sign_in_browser: "Der Browser ließ sich nicht öffnen.",
    sign_in_failed: "Die Anmeldung ist fehlgeschlagen.",
    error_unauthorized: "Bitte melde dich erneut an.",
    error_forbidden: "Dafür fehlen dir die Rechte.",
    error_not_found: "Nicht gefunden.",
    error_locked: "Jemand anderes bearbeitet die Datei gerade.",
    error_status: "Der Server antwortet mit {code}.",
    error_network: "Keine Verbindung zum Server.",
    sign_out_failed: "Die Abmeldung ist fehlgeschlagen. Versuche es erneut.",
    channel_taken: "Es gibt bereits einen Kanal mit diesem Namen.",
    error_invalid: "Unerwartete Antwort vom Server.",
    cancel: "Abbrechen",
    close: "Schließen",
    meeting_ended_for_all: "Die Besprechung wurde für alle beendet.",
    meeting_removed: "Du wurdest aus der Besprechung entfernt.",
    meeting_elsewhere: "Du bist auf einem anderen Gerät in dieser Besprechung.",
    meeting_lost: "Die Verbindung ist abgebrochen.",
    meeting_forbidden: "Du darfst an dieser Besprechung nicht teilnehmen.",
    meeting_gone: "Du bist nicht mehr in dieser Besprechung.",
    meeting_cannot_open: "Diese Besprechung lässt sich hier nicht öffnen.",
    meeting_browser_unsupported: "Die Besprechungs-App des Workspaces lässt Teams nicht beitreten (409 unsupported), daher öffnet sich die Besprechung im Browser.",
    meeting_browser_not_found: "Der Server hat für diese Besprechung keinen Besprechungsdienst gefunden (404), daher öffnet sich die Besprechung im Browser.",
    meeting_browser_no_media: "Diese Version von Teams kann keine Besprechungen halten, daher öffnet sich die Besprechung im Browser.",
    meeting_not_joined: "Der Besprechung konnte nicht beigetreten werden.",
    meeting_no_guest_link: "Kein Gastlink.",
    meeting_with: "Besprechung mit {name}",
    meeting_in: "Besprechung in {channel}",
    meeting_started: "{name} hat eine Besprechung gestartet: {text}",
    phone: "Telefon",
    guest: "Gast",
};

static PL: Texts = Texts {
    today: "Dzisiaj",
    yesterday: "Wczoraj",
    weekdays: ["Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota", "Niedziela"],
    months: ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"],
    date: "{weekday}, {day} {month}",
    date_with_year: "{weekday}, {day} {month} {year}",
    day_and_time: "{day}, {time}",
    last_admin: "Zanim opuścisz kanał, nadaj innej osobie rolę administratora.",
    meeting_title: "Spotkanie",
    you: "Ty",
    online: "Online",
    away: "Zaraz wracam",
    busy: "Zajęty",
    offline: "Offline",
    status_until: "do {time}",
    tomorrow: "jutra",
    status_for_hour: "1 godzina",
    status_for_today: "Dzisiaj",
    status_for_week: "Ten tydzień",
    status_for_ever: "Dopóki go nie zmienię",
    status_for_half_hour: "30 minut",
    status_suggestions: ["Na spotkaniu", "W drodze", "Na lunchu", "Na zwolnieniu", "Pracuję zdalnie", "Na urlopie"],
    status_in_past: "Wybierz czas, który jeszcze nie minął.",
    notifies_everyone: "Powiadamia wszystkich na kanale",
    notifies_online: "Powiadamia wszystkich, którzy są teraz online",
    admin: "Administrator",
    manager: "Menedżer",
    member: "Członek",
    two_names: "{a} i {b}",
    three_names: "{a}, {b} i {c}",
    names_and_more: "{a}, {b} i jeszcze {n}",
    starred: "Oznaczone",
    channels: "Kanały",
    direct: "Wiadomości prywatne",
    typing_one: "{name} pisze …",
    typing_few: "{names} piszą …",
    typing_many: "Kilka osób pisze …",
    last_reply_at: "Ostatnia odpowiedź o {time}",
    last_reply_on: "Ostatnia odpowiedź: {day}",
    thread: "Wątek",
    reply_placeholder: "Odpowiedz …",
    message_to: "Wiadomość do {name}",
    file: "Plik",
    file_cannot_go: "„{name}” nie może zostać wysłany. Usuń plik, a wiadomość zostanie wysłana.",
    file_not_attached: "Nie udało się dołączyć „{name}”.",
    file_not_uploaded: "Nie udało się przesłać „{name}”.",
    file_not_opened: "Nie udało się otworzyć pliku: {error}",
    file_not_saved: "Nie udało się zapisać pliku: {error}",
    file_over_limit: "Większy niż 1 GB",
    file_too_large: "Plik jest za duży.",
    file_not_accepted: "Plik nie został przyjęty ({status}).",
    signed_out: "Logowanie wygasło.",
    not_installed: "Teams nie jest zainstalowany w tym obszarze roboczym. Administrator może go zainstalować ze sklepu.",
    assistant: "Asystent",
    new_chat: "Nowy czat",
    ask_about: "Zapytaj {name} o {conversation} …",
    assistant_too_many_steps: "Asystent potrzebował zbyt wielu kroków i przerwał.",
    assistant_busy: "Asystent pracuje teraz w tym czacie nad czymś innym.",
    reported: "Zgłoszono. Administratorzy Twojego workspace się tym zajmą.",
    added_to_saved: "Dodano do zapisanych",
    removed_from_saved: "Usunięto z zapisanych",
    ai_consent_title: "Wysłać do AI?",
    ai_consent_text: "{name} to AI. Aby Ci odpowiedzieć, to, co do niego piszesz, trafia przez OpenRouter do Claude od Anthropic, a obok rozmowy także jej najnowsze wiadomości, również od innych osób. Nic z tego nie służy do reklam ani śledzenia.",
    ai_consent_yes: "Włącz",
    ai_consent_no: "Nie teraz",
    done: "Gotowe.",
    rejected: "Odrzucono.",
    failed: "To się nie udało.",
    change_gone: "Ta zmiana już nie istnieje.",
    sign_in_no_workspace: "Nie należysz jeszcze do żadnego obszaru roboczego. Utwórz go w przeglądarce lub poproś o zaproszenie.",
    sign_in_timed_out: "Logowanie w przeglądarce nie zostało dokończone.",
    sign_in_browser: "Nie udało się otworzyć przeglądarki.",
    sign_in_failed: "Logowanie nie powiodło się.",
    error_unauthorized: "Zaloguj się ponownie.",
    error_forbidden: "Nie masz do tego uprawnień.",
    error_not_found: "Nie znaleziono.",
    error_locked: "Ktoś inny edytuje teraz ten plik.",
    error_status: "Serwer odpowiedział kodem {code}.",
    error_network: "Brak połączenia z serwerem.",
    sign_out_failed: "Nie udało się wylogować. Spróbuj ponownie.",
    channel_taken: "Kanał o tej nazwie już istnieje.",
    error_invalid: "Nieoczekiwana odpowiedź serwera.",
    cancel: "Anuluj",
    close: "Zamknij",
    meeting_ended_for_all: "Spotkanie zostało zakończone dla wszystkich.",
    meeting_removed: "Usunięto cię ze spotkania.",
    meeting_elsewhere: "Jesteś w tym spotkaniu na innym urządzeniu.",
    meeting_lost: "Połączenie zostało przerwane.",
    meeting_forbidden: "Nie możesz dołączyć do tego spotkania.",
    meeting_gone: "Nie jesteś już w tym spotkaniu.",
    meeting_cannot_open: "Tego spotkania nie można tu otworzyć.",
    meeting_browser_unsupported: "Aplikacja spotkań w tym obszarze roboczym nie pozwala Teams dołączyć do rozmowy (409 unsupported), więc spotkanie otwiera się w przeglądarce.",
    meeting_browser_not_found: "Serwer nie znalazł usługi spotkań dla tego spotkania (404), więc spotkanie otwiera się w przeglądarce.",
    meeting_browser_no_media: "Ta wersja Teams nie obsługuje spotkań, więc spotkanie otwiera się w przeglądarce.",
    meeting_not_joined: "Nie udało się dołączyć do spotkania.",
    meeting_no_guest_link: "Brak linku dla gości.",
    meeting_with: "Spotkanie z: {name}",
    meeting_in: "Spotkanie w {channel}",
    meeting_started: "{name} rozpoczyna spotkanie: {text}",
    phone: "Telefon",
    guest: "Gość",
};

static NB: Texts = Texts {
    today: "I dag",
    yesterday: "I går",
    weekdays: ["Mandag", "Tirsdag", "Onsdag", "Torsdag", "Fredag", "Lørdag", "Søndag"],
    months: ["januar", "februar", "mars", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "desember"],
    date: "{weekday} {day}. {month}",
    date_with_year: "{weekday} {day}. {month} {year}",
    day_and_time: "{day} kl. {time}",
    last_admin: "Gjør et annet medlem til administrator før du forlater kanalen.",
    meeting_title: "Møte",
    you: "Du",
    online: "Pålogget",
    away: "Borte",
    busy: "Opptatt",
    offline: "Frakoblet",
    status_until: "til {time}",
    tomorrow: "i morgen",
    status_for_hour: "1 time",
    status_for_today: "I dag",
    status_for_week: "Denne uken",
    status_for_ever: "Til jeg endrer den",
    status_for_half_hour: "30 minutter",
    status_suggestions: ["I møte", "På vei", "På lunsj", "Syk", "Jobber hjemmefra", "På ferie"],
    status_in_past: "Velg et tidspunkt som ennå ikke er passert.",
    notifies_everyone: "Varsler alle i kanalen",
    notifies_online: "Varsler alle som er pålogget nå",
    admin: "Admin",
    manager: "Leder",
    member: "Medlem",
    two_names: "{a} og {b}",
    three_names: "{a}, {b} og {c}",
    names_and_more: "{a}, {b} og {n} til",
    starred: "Stjernemerket",
    channels: "Kanaler",
    direct: "Direktemeldinger",
    typing_one: "{name} skriver …",
    typing_few: "{names} skriver …",
    typing_many: "Flere personer skriver …",
    last_reply_at: "Siste svar kl. {time}",
    last_reply_on: "Siste svar: {day}",
    thread: "Tråd",
    reply_placeholder: "Svar …",
    message_to: "Melding til {name}",
    file: "Fil",
    file_cannot_go: "«{name}» kan ikke sendes. Fjern filen, så sendes meldingen.",
    file_not_attached: "«{name}» kunne ikke legges ved.",
    file_not_uploaded: "«{name}» kunne ikke lastes opp.",
    file_not_opened: "Filen kunne ikke åpnes: {error}",
    file_not_saved: "Filen kunne ikke lagres: {error}",
    file_over_limit: "Større enn 1 GB",
    file_too_large: "Filen er for stor.",
    file_not_accepted: "Filen ble ikke godtatt ({status}).",
    signed_out: "Påloggingen er utløpt.",
    not_installed: "Teams er ikke installert i dette arbeidsområdet. En administrator kan installere det fra butikken.",
    assistant: "Assistent",
    new_chat: "Ny chat",
    ask_about: "Spør {name} om {conversation} …",
    assistant_too_many_steps: "Assistenten trengte for mange steg og stoppet.",
    assistant_busy: "Assistenten jobber med noe annet i denne chatten akkurat nå.",
    reported: "Rapportert. Administratorene i arbeidsområdet ditt ser på det.",
    added_to_saved: "Lagt til i Lagret",
    removed_from_saved: "Fjernet fra Lagret",
    ai_consent_title: "Sende til KI-en?",
    ai_consent_text: "{name} er en KI. For å svare deg sendes det du skriver til den, til Claude fra Anthropic gjennom OpenRouter, og ved siden av en samtale også de nyeste meldingene i den, også andres. Ingenting brukes til reklame eller sporing.",
    ai_consent_yes: "Slå på",
    ai_consent_no: "Ikke nå",
    done: "Ferdig.",
    rejected: "Avvist.",
    failed: "Det gikk ikke.",
    change_gone: "Denne endringen finnes ikke lenger.",
    sign_in_no_workspace: "Du er ikke med i noe arbeidsområde ennå. Opprett et i nettleseren eller be om en invitasjon.",
    sign_in_timed_out: "Påloggingen i nettleseren ble ikke fullført.",
    sign_in_browser: "Nettleseren kunne ikke åpnes.",
    sign_in_failed: "Påloggingen mislyktes.",
    error_unauthorized: "Logg inn på nytt.",
    error_forbidden: "Du har ikke tilgang til dette.",
    error_not_found: "Ikke funnet.",
    error_locked: "Noen andre redigerer filen akkurat nå.",
    error_status: "Serveren svarte med {code}.",
    error_network: "Ingen forbindelse med serveren.",
    sign_out_failed: "Kunne ikke logge ut. Prøv igjen.",
    channel_taken: "Det finnes allerede en kanal med dette navnet.",
    error_invalid: "Uventet svar fra serveren.",
    cancel: "Avbryt",
    close: "Lukk",
    meeting_ended_for_all: "Møtet ble avsluttet for alle.",
    meeting_removed: "Du ble fjernet fra møtet.",
    meeting_elsewhere: "Du er med i dette møtet på en annen enhet.",
    meeting_lost: "Forbindelsen ble brutt.",
    meeting_forbidden: "Du har ikke tilgang til dette møtet.",
    meeting_gone: "Du er ikke lenger med i dette møtet.",
    meeting_cannot_open: "Dette møtet kan ikke åpnes her.",
    meeting_browser_unsupported: "Møteappen i arbeidsområdet lar ikke Teams bli med i samtalen (409 unsupported), så møtet åpnes i nettleseren.",
    meeting_browser_not_found: "Serveren fant ingen møtetjeneste for dette møtet (404), så møtet åpnes i nettleseren.",
    meeting_browser_no_media: "Denne versjonen av Teams kan ikke holde møter, så møtet åpnes i nettleseren.",
    meeting_not_joined: "Kunne ikke bli med i møtet.",
    meeting_no_guest_link: "Ingen gjestelenke.",
    meeting_with: "Møte med {name}",
    meeting_in: "Møte i {channel}",
    meeting_started: "{name} startet et møte: {text}",
    phone: "Telefon",
    guest: "Gjest",
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_tags_pick_the_language() {
        assert_eq!(Lang::of("de-DE"), Lang::De);
        assert_eq!(Lang::of("de_AT"), Lang::De);
        assert_eq!(Lang::of("pl"), Lang::Pl);
        assert_eq!(Lang::of("nb-NO"), Lang::Nb);
        assert_eq!(Lang::of("no"), Lang::Nb);
        assert_eq!(Lang::of("en-GB"), Lang::En);
        assert_eq!(Lang::of("fr-FR"), Lang::En);
        assert_eq!(Lang::of(""), Lang::En);
    }

    #[test]
    fn every_language_fills_the_same_places() {
        let places = |s: &str| {
            let mut found: Vec<String> = s.split('{').skip(1).filter_map(|p| p.split_once('}').map(|(n, _)| n.to_string())).collect();
            found.sort();
            found
        };
        let texts = |l: Lang| {
            let t = l.texts();
            vec![
                t.date,
                t.date_with_year,
                t.day_and_time,
                t.two_names,
                t.three_names,
                t.names_and_more,
                t.typing_one,
                t.typing_few,
                t.last_reply_at,
                t.last_reply_on,
                t.message_to,
                t.file_cannot_go,
                t.file_not_attached,
                t.file_not_uploaded,
                t.file_not_opened,
                t.file_not_saved,
                t.file_not_accepted,
                t.ask_about,
                t.error_status,
                t.meeting_with,
                t.meeting_in,
                t.meeting_started,
            ]
        };
        for lang in Lang::ALL {
            for (en, other) in texts(Lang::En).into_iter().zip(texts(lang)) {
                assert_eq!(places(en), places(other), "{lang:?}: {other}");
            }
        }
    }

    #[test]
    fn only_polish_has_a_few_form() {
        let forms = |lang| [1, 2, 4, 5, 12, 14, 22, 25, 112, 0].map(|n| plural(lang, n));
        assert_eq!(forms(Lang::Pl), ["one", "few", "few", "other", "other", "other", "few", "other", "other", "other"]);
        for lang in [Lang::En, Lang::De, Lang::Nb] {
            assert_eq!(forms(lang), ["one", "other", "other", "other", "other", "other", "other", "other", "other", "other"]);
        }
    }

    #[test]
    fn errors_read_in_the_language_and_keep_the_servers_message() {
        assert_eq!(fill(Lang::De.texts().file_not_attached, &[("name", "a.pdf")]), "„a.pdf“ ließ sich nicht anhängen.");
        assert_eq!(error(&ApiError::Status(400, "Zu lang".into())), "Zu lang");
    }
}
