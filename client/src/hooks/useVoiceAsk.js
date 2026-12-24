import { useCallback, useEffect, useRef, useState } from "react";

function getSpeechRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/**
 * Browser-native Voice Ask the Match hook (B3):
 * - Single-utterance SpeechRecognition ONLY on explicit user click (never continuous, never records/stores audio).
 * - Optional SpeechSynthesis playback with explicit stop and replay controls.
 * - Gracefully degrades on unsupported browsers, permission denial, silence, network errors, and offline mode.
 */
export function useVoiceAsk({ isOffline = false, onTranscript = null } = {}) {
  const [sttSupported] = useState(() => Boolean(getSpeechRecognitionCtor()));
  const [ttsSupported] = useState(
    () => typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function"
  );
  const [voiceState, setVoiceState] = useState("idle"); // idle | listening | error
  const [interimTranscript, setInterimTranscript] = useState("");
  const [voiceNotice, setVoiceNotice] = useState(null);
  const [voiceError, setVoiceError] = useState(null);
  const [speakingId, setSpeakingId] = useState(null);
  const [autoSpeak, setAutoSpeak] = useState(false);

  const recognitionRef = useRef(null);
  const finalTranscriptRef = useRef("");
  const onTranscriptRef = useRef(onTranscript);
  const hadErrorRef = useRef(false);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setSpeakingId(null);
  }, []);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore if already stopped
      }
    }
  }, []);

  const speak = useCallback(
    (text, id = "latest") => {
      if (!ttsSupported || !text || isOffline) return false;
      stopSpeaking();
      try {
        const utterance = new window.SpeechSynthesisUtterance(String(text));
        utterance.rate = 1.0;
        utterance.pitch = 1.0;
        utterance.onstart = () => setSpeakingId(id);
        utterance.onend = () => setSpeakingId((cur) => (cur === id ? null : cur));
        utterance.onerror = () => setSpeakingId((cur) => (cur === id ? null : cur));
        window.speechSynthesis.speak(utterance);
        setSpeakingId(id);
        return true;
      } catch {
        setSpeakingId(null);
        return false;
      }
    },
    [ttsSupported, isOffline, stopSpeaking]
  );

  const startListening = useCallback(() => {
    if (isOffline) {
      setVoiceError("Voice input requires an internet connection.");
      setVoiceState("error");
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError("Voice input isn't supported in this browser — type your question below.");
      setVoiceState("error");
      return;
    }

    // Never let the mic capture our own TTS output
    stopSpeaking();
    setVoiceError(null);
    setVoiceNotice(null);
    setInterimTranscript("");
    finalTranscriptRef.current = "";
    hadErrorRef.current = false;

    const recognition = new Ctor();
    recognitionRef.current = recognition;
    recognition.continuous = false; // strictly single question per click
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = navigator.language || "en-IN";

    recognition.onstart = () => {
      setVoiceState("listening");
    };

    recognition.onresult = (event) => {
      let interim = "";
      let finalText = finalTranscriptRef.current;
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const phrase = res?.[0]?.transcript || "";
        if (res.isFinal) {
          finalText = `${finalText} ${phrase}`.replace(/\s+/g, " ").trim();
        } else {
          interim = `${interim} ${phrase}`.replace(/\s+/g, " ").trim();
        }
      }
      finalTranscriptRef.current = finalText;
      setInterimTranscript(interim);
      if (finalText && onTranscriptRef.current) {
        onTranscriptRef.current(finalText);
      }
    };

    recognition.onerror = (event) => {
      hadErrorRef.current = true;
      const code = event?.error || "unknown";
      let msg = "Unable to capture voice input. Please type your question.";
      if (code === "not-allowed" || code === "service-not-allowed") {
        msg = "Microphone permission denied. Allow microphone access or type your question.";
      } else if (code === "no-speech") {
        msg = "No speech detected. Try again or type your question.";
      } else if (code === "audio-capture") {
        msg = "No microphone found on this device.";
      } else if (code === "network") {
        msg = "Speech recognition failed due to a network error.";
      } else if (code === "aborted") {
        hadErrorRef.current = false;
        setVoiceState("idle");
        return;
      }
      setVoiceError(msg);
      setVoiceState("error");
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      setInterimTranscript("");
      if (!hadErrorRef.current) {
        setVoiceState("idle");
        if (finalTranscriptRef.current) {
          setVoiceNotice("Transcribed — edit if needed, then press Ask.");
        } else {
          setVoiceError("No speech detected. Try again or type your question.");
          setVoiceState("error");
        }
      }
    };

    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setVoiceError("Could not start microphone. Please try again.");
      setVoiceState("error");
    }
  }, [isOffline, stopSpeaking]);

  const toggleListening = useCallback(() => {
    if (voiceState === "listening") {
      stopListening();
    } else {
      startListening();
    }
  }, [voiceState, startListening, stopListening]);

  const clearVoiceFeedback = useCallback(() => {
    setVoiceError(null);
    setVoiceNotice(null);
    if (voiceState === "error") setVoiceState("idle");
  }, [voiceState]);

  // Stop mic & speech cleanly if user goes offline or unmounts
  useEffect(() => {
    if (isOffline) {
      stopListening();
      stopSpeaking();
    }
  }, [isOffline, stopListening, stopSpeaking]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
      stopSpeaking();
    };
  }, [stopSpeaking]);

  return {
    sttSupported,
    ttsSupported,
    isListening: voiceState === "listening",
    isSpeaking: speakingId !== null,
    speakingId,
    voiceState,
    interimTranscript,
    voiceNotice,
    voiceError,
    autoSpeak,
    setAutoSpeak,
    toggleListening,
    stopListening,
    speak,
    stopSpeaking,
    clearVoiceFeedback,
  };
}
