//! Lines about a conversation ("Anna added Ben", "Anna started a huddle") in the program's
//! language, from what happened (`event`) as the server keeps it next to an English text. The
//! words are those of the web's `shared/system.ts`; a kind this engine does not know yet keeps
//! the stored text.

use serde_json::Value;

use crate::lang::Lang;

/// The line of `event` in `lang`, or none when the event is not one this engine knows.
pub fn line(event: &Value, lang: Lang) -> Option<String> {
    let field = |name: &str| event.get(name).and_then(Value::as_str).unwrap_or_default();
    let (who, whom, topic) = (field("who"), field("whom"), field("topic"));
    let kind = field("kind");
    let (open, close) = match lang {
        Lang::En => ("“", "”"),
        Lang::De => ("„", "“"),
        Lang::Pl => ("„", "”"),
        Lang::Nb => ("«", "»"),
    };
    let name = if matches!(kind, "hookConnected" | "hookRemoved" | "appJoined" | "appAdded" | "appRemoved") {
        format!("{open}{}{close}", field("name"))
    } else {
        field("name").to_string()
    };
    let minutes = event.get("minutes").and_then(Value::as_u64).unwrap_or_default();
    let text = match (lang, kind) {
        (Lang::En, "created") => format!("{who} created #{name}"),
        (Lang::En, "renamed") => format!("{who} renamed the channel to #{name}"),
        (Lang::En, "topic") => format!("{who} changed the topic: {topic}"),
        (Lang::En, "topicRemoved") => format!("{who} removed the topic"),
        (Lang::En, "public") => format!("{who} made the channel public"),
        (Lang::En, "private") => format!("{who} made the channel private"),
        (Lang::En, "archived") => format!("{who} archived the channel"),
        (Lang::En, "restored") => format!("{who} restored the channel"),
        (Lang::En, "mandatory") => format!("{who} made the channel mandatory for everyone in the workspace"),
        (Lang::En, "voluntary") => format!("{who} made the channel voluntary again"),
        (Lang::En, "joined") => format!("{who} joined the channel"),
        (Lang::En, "left") => format!("{who} left the channel"),
        (Lang::En, "added") => format!("{who} added {whom}"),
        (Lang::En, "removed") => format!("{who} removed {whom}"),
        (Lang::En, "pinned") => format!("{who} pinned a message"),
        (Lang::En, "hookConnected") => format!("{who} connected the integration {name}"),
        (Lang::En, "hookRemoved") => format!("{who} disconnected the integration {name}"),
        (Lang::En, "appJoined") => format!("The app {name} joined"),
        (Lang::En, "appAdded") => format!("{who} added the app {name}"),
        (Lang::En, "appRemoved") => format!("{who} removed the app {name}"),
        (Lang::En, "huddleStarted") => format!("{who} started a huddle"),
        (Lang::En, "huddleEnded") => format!("Huddle with {whom} ended after {minutes} min"),

        (Lang::De, "created") => format!("{who} hat #{name} erstellt"),
        (Lang::De, "renamed") => format!("{who} hat den Kanal in #{name} umbenannt"),
        (Lang::De, "topic") => format!("{who} hat das Thema geändert: {topic}"),
        (Lang::De, "topicRemoved") => format!("{who} hat das Thema entfernt"),
        (Lang::De, "public") => format!("{who} hat den Kanal öffentlich gemacht"),
        (Lang::De, "private") => format!("{who} hat den Kanal privat gemacht"),
        (Lang::De, "archived") => format!("{who} hat den Kanal archiviert"),
        (Lang::De, "restored") => format!("{who} hat den Kanal wiederhergestellt"),
        (Lang::De, "mandatory") => format!("{who} hat den Kanal für alle im Workspace verbindlich gemacht"),
        (Lang::De, "voluntary") => format!("{who} hat den Kanal wieder freiwillig gemacht"),
        (Lang::De, "joined") => format!("{who} ist beigetreten"),
        (Lang::De, "left") => format!("{who} hat den Kanal verlassen"),
        (Lang::De, "added") => format!("{who} hat {whom} hinzugefügt"),
        (Lang::De, "removed") => format!("{who} hat {whom} entfernt"),
        (Lang::De, "pinned") => format!("{who} hat eine Nachricht angeheftet"),
        (Lang::De, "hookConnected") => format!("{who} hat die Integration {name} verbunden"),
        (Lang::De, "hookRemoved") => format!("{who} hat die Integration {name} getrennt"),
        (Lang::De, "appJoined") => format!("Die App {name} ist beigetreten"),
        (Lang::De, "appAdded") => format!("{who} hat die App {name} hinzugefügt"),
        (Lang::De, "appRemoved") => format!("{who} hat die App {name} entfernt"),
        (Lang::De, "huddleStarted") => format!("{who} hat einen Huddle gestartet"),
        (Lang::De, "huddleEnded") => format!("Huddle mit {whom} nach {minutes} Min. beendet"),

        (Lang::Pl, "created") => format!("{who} tworzy #{name}"),
        (Lang::Pl, "renamed") => format!("{who} zmienia nazwę kanału na #{name}"),
        (Lang::Pl, "topic") => format!("{who} zmienia temat: {topic}"),
        (Lang::Pl, "topicRemoved") => format!("{who} usuwa temat"),
        (Lang::Pl, "public") => format!("{who} ustawia kanał jako publiczny"),
        (Lang::Pl, "private") => format!("{who} ustawia kanał jako prywatny"),
        (Lang::Pl, "archived") => format!("{who} archiwizuje kanał"),
        (Lang::Pl, "restored") => format!("{who} przywraca kanał"),
        (Lang::Pl, "mandatory") => format!("{who} ustawia kanał jako obowiązkowy dla wszystkich w przestrzeni roboczej"),
        (Lang::Pl, "voluntary") => format!("{who} ustawia kanał z powrotem jako dobrowolny"),
        (Lang::Pl, "joined") => format!("{who} dołącza do kanału"),
        (Lang::Pl, "left") => format!("{who} opuszcza kanał"),
        (Lang::Pl, "added") => format!("{who} dodaje: {whom}"),
        (Lang::Pl, "removed") => format!("{who} usuwa: {whom}"),
        (Lang::Pl, "pinned") => format!("{who} przypina wiadomość"),
        (Lang::Pl, "hookConnected") => format!("{who} podłącza integrację {name}"),
        (Lang::Pl, "hookRemoved") => format!("{who} odłącza integrację {name}"),
        (Lang::Pl, "appJoined") => format!("Aplikacja {name} dołącza"),
        (Lang::Pl, "appAdded") => format!("{who} dodaje aplikację {name}"),
        (Lang::Pl, "appRemoved") => format!("{who} usuwa aplikację {name}"),
        (Lang::Pl, "huddleStarted") => format!("{who} rozpoczyna huddle"),
        (Lang::Pl, "huddleEnded") => format!("Huddle ({whom}) zakończony po {minutes} min"),

        (Lang::Nb, "created") => format!("{who} opprettet #{name}"),
        (Lang::Nb, "renamed") => format!("{who} ga kanalen nytt navn: #{name}"),
        (Lang::Nb, "topic") => format!("{who} endret emnet: {topic}"),
        (Lang::Nb, "topicRemoved") => format!("{who} fjernet emnet"),
        (Lang::Nb, "public") => format!("{who} gjorde kanalen offentlig"),
        (Lang::Nb, "private") => format!("{who} gjorde kanalen privat"),
        (Lang::Nb, "archived") => format!("{who} arkiverte kanalen"),
        (Lang::Nb, "restored") => format!("{who} gjenopprettet kanalen"),
        (Lang::Nb, "mandatory") => format!("{who} gjorde kanalen obligatorisk for alle i arbeidsområdet"),
        (Lang::Nb, "voluntary") => format!("{who} gjorde kanalen frivillig igjen"),
        (Lang::Nb, "joined") => format!("{who} ble med i kanalen"),
        (Lang::Nb, "left") => format!("{who} forlot kanalen"),
        (Lang::Nb, "added") => format!("{who} la til {whom}"),
        (Lang::Nb, "removed") => format!("{who} fjernet {whom}"),
        (Lang::Nb, "pinned") => format!("{who} festet en melding"),
        (Lang::Nb, "hookConnected") => format!("{who} koblet til integrasjonen {name}"),
        (Lang::Nb, "hookRemoved") => format!("{who} koblet fra integrasjonen {name}"),
        (Lang::Nb, "appJoined") => format!("Appen {name} ble med"),
        (Lang::Nb, "appAdded") => format!("{who} la til appen {name}"),
        (Lang::Nb, "appRemoved") => format!("{who} fjernet appen {name}"),
        (Lang::Nb, "huddleStarted") => format!("{who} startet en huddle"),
        (Lang::Nb, "huddleEnded") => format!("Huddle med {whom} ble avsluttet etter {minutes} min"),
        _ => return None,
    };
    Some(text)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::line;
    use crate::lang::Lang;

    #[test]
    fn a_line_reads_in_each_language_as_on_the_web() {
        let ended = json!({ "kind": "huddleEnded", "whom": "@[Ben](person:b2)", "minutes": 12, "session": "s1" });
        assert_eq!(line(&ended, Lang::En).as_deref(), Some("Huddle with @[Ben](person:b2) ended after 12 min"));
        assert_eq!(line(&ended, Lang::De).as_deref(), Some("Huddle mit @[Ben](person:b2) nach 12 Min. beendet"));
        assert_eq!(line(&ended, Lang::Pl).as_deref(), Some("Huddle (@[Ben](person:b2)) zakończony po 12 min"));
        assert_eq!(line(&ended, Lang::Nb).as_deref(), Some("Huddle med @[Ben](person:b2) ble avsluttet etter 12 min"));
        let joined = json!({ "kind": "appJoined", "name": "Build bot" });
        assert_eq!(line(&joined, Lang::De).as_deref(), Some("Die App „Build bot“ ist beigetreten"));
        assert_eq!(line(&joined, Lang::Nb).as_deref(), Some("Appen «Build bot» ble med"));
    }

    #[test]
    fn an_unknown_event_keeps_the_stored_text() {
        assert_eq!(line(&json!({ "kind": "somethingNew", "who": "Anna" }), Lang::De), None);
        assert_eq!(line(&json!(null), Lang::En), None);
    }
}
