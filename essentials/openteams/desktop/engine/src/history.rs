//! Where the person has been in a workspace's main pane, so they can go back and forward again
//! as in a browser. A thread or the assistant beside a conversation is not a place of its own.

use crate::assistant::Ask;
use crate::space::{SIDEBAR, Space};
use crate::view::{AssistantPlace, Showing};

/// Places kept in each direction; the oldest go first.
const KEPT: usize = 50;

/// What the main pane shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    Conversation(String),
    /// A chat with the assistant; none is a new one that no message started yet.
    Chat(Option<String>),
    AllChats,
    /// Threads or Saved.
    List(Showing),
}

#[derive(Debug, Default)]
pub struct History {
    /// The place the main pane showed when it was last looked at.
    here: Option<Place>,
    back: Vec<Place>,
    forward: Vec<Place>,
}

impl History {
    pub fn can_go_back(&self) -> bool {
        !self.back.is_empty()
    }

    pub fn can_go_forward(&self) -> bool {
        !self.forward.is_empty()
    }
}

fn keep(places: &mut Vec<Place>, place: Place) {
    if places.len() == KEPT {
        places.remove(0);
    }
    places.push(place);
}

impl Space {
    fn place(&self) -> Option<Place> {
        match self.assistant.place {
            AssistantPlace::Chat => Some(Place::Chat(self.assistant.chat.id.clone())),
            AssistantPlace::All => Some(Place::AllChats),
            AssistantPlace::Hidden | AssistantPlace::Beside => match self.showing {
                Showing::Conversation => self.open.clone().map(Place::Conversation),
                list => Some(Place::List(list)),
            },
        }
    }

    /// Looks at the main pane after anything that may have changed it. When the person went
    /// somewhere else, the place they left is where back leads, and forward leads nowhere.
    pub fn visited(&mut self) {
        let now = self.place();
        if now == self.history.here {
            return;
        }
        let left = std::mem::replace(&mut self.history.here, now);
        // A new chat that its first message started is the same place, now with an id.
        let started = matches!((&left, &self.history.here), (Some(Place::Chat(None)), Some(Place::Chat(Some(_)))));
        if let Some(left) = left.filter(|_| !started) {
            keep(&mut self.history.back, left);
            self.history.forward.clear();
            self.dirty |= SIDEBAR;
        }
    }

    /// Shows the place before this one (`back`), or the one the person came back from.
    pub fn go(&mut self, back: bool) {
        self.visited();
        let h = &mut self.history;
        let (from, to) = if back { (&mut h.back, &mut h.forward) } else { (&mut h.forward, &mut h.back) };
        let Some(place) = from.pop() else {
            return;
        };
        if let Some(here) = h.here.take() {
            keep(to, here);
        }
        match place {
            Place::Conversation(id) => {
                self.open_channel(&id);
                self.assistant_make_room(false);
            }
            Place::List(list) => {
                self.show(list);
                self.assistant_make_room(false);
            }
            Place::Chat(Some(id)) => self.assistant_ask(Ask::Open(Some(id))),
            Place::Chat(None) => self.assistant_ask(Ask::New),
            Place::AllChats => self.assistant_ask(Ask::All),
        }
        self.history.here = self.place();
        self.dirty |= SIDEBAR;
    }
}
