import type { Page } from '@playwright/test';

export const MOCK_JITSI_SCRIPT = `
(function() {
  function EventEmitter() {
    this._events = {};
  }
  EventEmitter.prototype.on = function(evt, handler) {
    (this._events[evt] = this._events[evt] || []).push(handler);
    return this;
  };
  EventEmitter.prototype.addEventListener = EventEmitter.prototype.on;
  EventEmitter.prototype.removeEventListener = function(evt, handler) {
    if (!this._events[evt]) return;
    this._events[evt] = this._events[evt].filter(function(h) { return h !== handler; });
  };
  EventEmitter.prototype.emit = function(evt) {
    var args = Array.prototype.slice.call(arguments, 1);
    var list = (this._events[evt] || []).slice();
    for (var i = 0; i < list.length; i++) list[i].apply(this, args);
  };

  function MockTrack(type) {
    this._type = type || 'audio';
    this._muted = false;
  }
  MockTrack.prototype.getType = function() { return this._type; };
  MockTrack.prototype.videoType = 'camera';
  MockTrack.prototype.isLocal = function() { return true; };
  MockTrack.prototype.isMuted = function() { return this._muted; };
  MockTrack.prototype.mute = function() { this._muted = true; return Promise.resolve(); };
  MockTrack.prototype.unmute = function() { this._muted = false; return Promise.resolve(); };
  MockTrack.prototype.attach = function(el) {};
  MockTrack.prototype.detach = function(el) {};
  MockTrack.prototype.dispose = function() { return Promise.resolve(); };
  MockTrack.prototype.addEventListener = function() {};
  MockTrack.prototype.removeEventListener = function() {};
  MockTrack.prototype.getId = function() { return 'mock-track-' + this._type; };

  var E2E_BUS_PREFIX = 'loungemesh:e2e:cmdbus:';

  function getPeerId() {
    try {
      var id = sessionStorage.getItem('e2e:jitsi:peerId');
      if (!id) {
        id = 'peer-' + Math.random().toString(36).slice(2, 10);
        sessionStorage.setItem('e2e:jitsi:peerId', id);
      }
      return id;
    } catch (e) {
      return 'peer-local';
    }
  }

  function readBus(room) {
    try {
      var raw = localStorage.getItem(E2E_BUS_PREFIX + room);
      if (!raw) return { peers: {}, cmds: [], seq: 0 };
      var bus = JSON.parse(raw);
      bus.peers = bus.peers || {};
      bus.cmds = bus.cmds || [];
      bus.seq = bus.seq || 0;
      return bus;
    } catch (e) {
      return { peers: {}, cmds: [], seq: 0 };
    }
  }

  function writeBus(room, data) {
    try {
      localStorage.setItem(E2E_BUS_PREFIX + room, JSON.stringify(data));
    } catch (e) { /* ignore quota */ }
  }

  function MockConference(roomName) {
    EventEmitter.call(this);
    this._participants = [];
    this._room = roomName || 'default';
    this._peerId = getPeerId();
    this._listeners = {};
    this._knownPeers = {};
    this._lastCmdSeq = 0;
    var self = this;
  }
  MockConference.prototype = Object.create(EventEmitter.prototype);

  MockConference.prototype._deliver = function(name, value, senderId) {
    var list = this._listeners[name] || [];
    var payload = { value: value };
    for (var i = 0; i < list.length; i++) {
      try { list[i](payload, senderId); } catch (e) {}
    }
  };

  MockConference.prototype._ingestCommands = function(bus) {
    var self = this;
    for (var i = 0; i < bus.cmds.length; i++) {
      var c = bus.cmds[i];
      if (!c || c.seq <= self._lastCmdSeq) continue;
      if (c.from === self._peerId) continue;
      self._deliver(c.name, c.value, c.from);
      if (c.seq > self._lastCmdSeq) self._lastCmdSeq = c.seq;
    }
  };

  MockConference.prototype._watchPeers = function(bus) {
    var self = this;
    Object.keys(bus.peers).forEach(function(pid) {
      if (pid === self._peerId || self._knownPeers[pid]) return;
      self._knownPeers[pid] = true;
      self.emit('conference.userJoined', pid, { _displayName: pid });
    });
  };

  MockConference.prototype._onBusChanged = function() {
    var bus = readBus(this._room);
    this._watchPeers(bus);
    this._ingestCommands(bus);
  };

  MockConference.prototype.join = function() {
    var self = this;
    window.__e2eAddRemoteAudio = function(pid, stream) {
      var track = new MockTrack('audio');
      track.isLocal = function() { return false; };
      track.getParticipantId = function() { return pid; };
      track.getId = function() { return stream.getAudioTracks()[0].id; };
      track.getOriginalStream = function() { return stream; };
      track.attach = function(el) { el.srcObject = stream; };
      track.detach = function(el) { el.srcObject = null; };
      self.emit('conference.trackAdded', track);
    };
    var bus = readBus(this._room);
    bus.peers[self._peerId] = { ts: Date.now() };
    writeBus(self._room, bus);
    try {
      window.addEventListener('storage', function(e) {
        if (e.key === E2E_BUS_PREFIX + self._room) self._onBusChanged();
      });
    } catch (e) { /* ignore */ }
    setTimeout(function() {
      self._onBusChanged();
      self.emit('conference.conferenceJoined');
    }, 20);
  };

  MockConference.prototype.leave = function() { return Promise.resolve(); };
  MockConference.prototype.myUserId = function() { return this._peerId; };
  MockConference.prototype.getParticipants = function() { return this._participants; };
  MockConference.prototype.setDisplayName = function(name) {};
  MockConference.prototype.sendTextMessage = function() {};
  MockConference.prototype.sendMessage = function() {};
  MockConference.prototype.sendCommand = function(name, obj) {
    var value = obj && obj.value;
    var bus = readBus(this._room);
    bus.seq = (bus.seq || 0) + 1;
    bus.cmds.push({ from: this._peerId, name: name, value: value, seq: bus.seq });
    if (bus.cmds.length > 300) bus.cmds = bus.cmds.slice(-300);
    writeBus(this._room, bus);
    this._deliver(name, value, this._peerId);
    this._lastCmdSeq = bus.seq;
  };
  MockConference.prototype.removeCommand = function() {};
  MockConference.prototype.addCommandListener = function(name, fn) {
    if (!this._listeners[name]) this._listeners[name] = [];
    this._listeners[name].push(fn);
  };
  MockConference.prototype.addTrack = function() { return Promise.resolve(); };
  MockConference.prototype.removeTrack = function() { return Promise.resolve(); };
  MockConference.prototype.replaceTrack = function() { return Promise.resolve(); };
  MockConference.prototype.setLocalParticipantProperty = function() {};
  MockConference.prototype.setReceiverConstraints = function() {};
  MockConference.prototype.getLocalVideoTrack = function() { return null; };

  function MockConnection() {
    EventEmitter.call(this);
    this.xmpp = { lastErrorMsg: '', connection: { jingle: { getStunAndTurnCredentials: function() {} } } };
    this.jingle = { getStunAndTurnCredentials: function() {} };
  }
  MockConnection.prototype = Object.create(EventEmitter.prototype);
  MockConnection.prototype.connect = function() {
    var self = this;
    setTimeout(function() {
      self.emit('connection.connectionEstablished');
    }, 20);
  };
  MockConnection.prototype.disconnect = function() { return Promise.resolve(); };
  MockConnection.prototype.initJitsiConference = function(name) {
    return new MockConference(name);
  };

  window.JitsiMeetJS = {
    setLogLevel: function() {},
    logLevels: { ERROR: 'error', OFF: 'off' },
    init: function() {},
    events: {
      connection: {
        CONNECTION_ESTABLISHED: 'connection.connectionEstablished',
        CONNECTION_FAILED: 'connection.connectionFailed',
        CONNECTION_DISCONNECTED: 'connection.connectionDisconnected',
      },
      conference: {
        USER_JOINED: 'conference.userJoined',
        USER_LEFT: 'conference.userLeft',
        CONFERENCE_JOINED: 'conference.conferenceJoined',
        CONFERENCE_FAILED: 'conference.conferenceFailed',
        CONFERENCE_ERROR: 'conference.conferenceError',
        TRACK_ADDED: 'conference.trackAdded',
        TRACK_MUTE_CHANGED: 'conference.trackMuteChanged',
        TRACK_REMOVED: 'conference.trackRemoved',
        MESSAGE_RECEIVED: 'conference.messageReceived',
        PARTICIPANT_PROPERTY_CHANGED: 'conference.participantPropertyChanged',
        DISPLAY_NAME_CHANGED: 'conference.displayNameChanged',
      },
    },
    JitsiConnection: MockConnection,
    createLocalTracks: function(options) {
      var devs = (options && options.devices) || ['audio', 'video'];
      return Promise.resolve(devs.map(function(d) { return new MockTrack(d); }));
    },
  };
})();
`;

/** Observe the adapter's real playback GainNode for a synthetic remote stream. */
export async function addRemoteAudio(page: Page, peerId: string) {
  return page.evaluateHandle((id) => {
    const context = new AudioContext();
    const { stream } = context.createMediaStreamDestination();
    const connect = AudioNode.prototype.connect;
    let playback: GainNode | undefined;
    // Only observe connections made during this synchronous TRACK_ADDED event.
    AudioNode.prototype.connect = new Proxy(connect, {
      apply(target, source, args) {
        const result = Reflect.apply(target, source, args);
        if (source instanceof MediaStreamAudioSourceNode && source.mediaStream.id === stream.id &&
            args[0] instanceof GainNode) {
          playback = args[0];
        }
        return result;
      },
    });
    try {
      const mock = window as Window & {
        __e2eAddRemoteAudio?: (peer: string, audio: MediaStream) => void;
      };
      mock.__e2eAddRemoteAudio!(id, stream);
    } finally {
      AudioNode.prototype.connect = connect;
    }
    if (!playback) throw new Error('Remote track has no playback gain for ' + id);
    return playback;
  }, peerId);
}

/** Fixed Jitsi participant id per browser context (enables multi-tab E2E command relay). */
export async function setE2EPeerId(page: Page, peerId: string) {
  await page.addInitScript((id: string) => {
    sessionStorage.setItem('e2e:jitsi:peerId', id);
  }, peerId);
}

export async function setupE2EMocks(page: Page) {
  await page.route('**/libs/lib-jitsi-meet.min.js', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: MOCK_JITSI_SCRIPT,
    });
  });

  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Unauthorized' }),
    });
  });
}
