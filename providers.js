const WebSocket = require('ws');

class Live {
  constructor(emit, fail, Socket = WebSocket, automatic = false) {
    this.emit = emit;
    this.autoId = 0;
    this.autoResponding = false;
    this.leadingText = "";
    this.response = null;
    this.pendingEnd = null;
    this.activityOpen = false;
    this.closed = false;
    const model = process.env.GEMINI_LIVE_MODEL || 'gemini-3.1-flash-live-preview';
    const endpoint = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
    this.ws = new Socket(endpoint, {
      headers:{'x-goog-api-key':process.env.GEMINI_API_KEY},
      handshakeTimeout:10000
    });
    const onFailure = message => {
      if (this.closed) return;
      this.closed = true;
      fail(message);
    };
    this.watchBoundary = () => {
      if (this.boundaryTimer) return;
      this.boundaryTimer = setTimeout(()=>onFailure('Gemini did not finish the interrupted turn. Start a new session and try Click to talk.'),8000);
      this.boundaryTimer.unref();
    };
    this.ws.on('open', () => this.send({setup:{
      model:'models/'+model.replace(/^models\//,''),
      generationConfig:{responseModalities:['AUDIO']},
      systemInstruction:{parts:[{text:'Answer briefly in English using recent camera frames and conversation history. Say when the image is unclear.'}]},
      realtimeInputConfig:{automaticActivityDetection:automatic
        ? {startOfSpeechSensitivity:'START_SENSITIVITY_HIGH',silenceDurationMs:260,prefixPaddingMs:120}
        : {disabled:true},
        activityHandling:'START_OF_ACTIVITY_INTERRUPTS',turnCoverage:'TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO'},
      contextWindowCompression:{slidingWindow:{}},
      outputAudioTranscription:{}
    }}));
    this.ws.on('message', raw => {
      if (this.closed) return;
      try {
        const event = JSON.parse(raw);
        if (event.error) throw Error(event.error.message || 'Gemini Live request failed');
        if (event.setupComplete) emit({type:'ready'});
        if (event.serverContent) {
          if (automatic) this.receiveAutomatic(event.serverContent);
          else this.receive(event.serverContent);
        }
      } catch (err) { onFailure(err.message); }
    });
    this.ws.on('error', err => onFailure(err.message));
    this.ws.on('close', (code,reason) => onFailure('Gemini Live disconnected ('+code+'): '+(reason || 'session closed')));
  }
  send(message) {
    if (this.ws.bufferedAmount > 2000000) throw Error('Gemini connection is falling behind');
    this.ws.send(JSON.stringify(message));
  }
  frame(jpeg) {
    this.send({realtimeInput:{video:{mimeType:'image/jpeg',data:jpeg}}});
  }
  startActivity() {
    if (!this.activityOpen) this.send({realtimeInput:{activityStart:{}}});
    this.activityOpen = true;
  }
  audio(pcm) {
    this.send({realtimeInput:{audio:{mimeType:'audio/pcm;rate=24000',data:pcm.toString('base64')}}});
  }
  finishAudioStream() { this.send({realtimeInput:{audioStreamEnd:true}}); }
  reply(id) {
    // Gemini output has no response ID. Keep the next activity open until the
    // prior turnComplete arrives, so late chunks cannot attach to a new turn.
    if (this.response) { this.pendingEnd = id; return; }
    this.activityOpen = false;
    this.response = {id,cut:false,ack:false,generated:false};
    this.send({realtimeInput:{activityEnd:{}}});
  }
  cancel(id) {
    if (this.pendingEnd === id) {
      this.pendingEnd = null;
      this.emit({type:'not_started',id});
      return;
    }
    const response = this.response;
    if (!response || response.id !== id) { this.emit({type:'already_done',id}); return; }
    response.cut = true;
    this.watchBoundary();
    if (response.generated) {
      response.ack = true;
      this.emit({type:'already_done',id});
    }
    // The following startActivity call sends Gemini's barge-in signal.
  }
  receiveAutomatic(content) {
    // The provider owns both speech boundaries. No local activityEnd or
    // acknowledgement gates the next microphone packet or response.
    if (content.interrupted) {
      this.emit({type:'provider_interrupted',id:this.autoId});
      this.autoResponding = false;
      this.leadingText = '';
      return;
    }
    const chunks = (content.modelTurn?.parts || []).map(part=>part.inlineData)
      .filter(data=>data?.mimeType?.startsWith('audio/pcm') && data.data);
    if (chunks.length && !this.autoResponding) {
      this.autoResponding = true;
      this.emit({type:'response_started',id:++this.autoId});
    }
    const id = this.autoId;
    for (const chunk of chunks) this.emit({type:'audio',id,data:chunk.data});
    this.leadingText += content.outputTranscription?.text || '';
    if (this.autoResponding && this.leadingText) {
      this.emit({type:'text',id,text:this.leadingText});
      this.leadingText = '';
    }
    if (content.turnComplete) {
      if (this.autoResponding) this.emit({type:'done',id});
      this.autoResponding = false;
      this.leadingText = '';
    }
  }
  receive(content) {
    const r = this.response;
    if (!r) return;
    const id = r.id;
    if (content.interrupted) {
      r.cut = true;
      if (!r.ack) this.emit({type:'cancelled',id});
      r.ack = true;
    }
    if (!r.cut) {
      for (const part of content.modelTurn?.parts || []) {
        const audio = part.inlineData;
        if (audio?.mimeType?.startsWith('audio/pcm') && audio.data)
          this.emit({type:'audio',id,data:audio.data});
      }
      if (content.outputTranscription?.text)
        this.emit({type:'text',id,text:content.outputTranscription.text});
    }
    if (content.generationComplete) r.generated = true;
    if (content.turnComplete) {
      clearTimeout(this.boundaryTimer);
      this.boundaryTimer = null;
      if (!r.ack) this.emit({type:r.cut ? 'already_done' : 'done',id});
      this.response = null;
      if (this.pendingEnd !== null) {
        const next = this.pendingEnd;
        this.pendingEnd = null;
        this.reply(next);
      }
    }
  }
  close() { clearTimeout(this.boundaryTimer); this.closed = true; this.ws.close(); }
}

module.exports = {Live};
