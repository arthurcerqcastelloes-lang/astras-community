import { api } from './bridge.js'

const recognitionClass = () => window.SpeechRecognition || window.webkitSpeechRecognition
const defaultVoice = { locale: 'pt-BR', rate: 1, pitch: 1, volume: 1, wakeWord: 'Astras', continuous: false }

function browserVoices() {
  return (window.speechSynthesis?.getVoices() ?? []).map((voice) => ({
    id: `browser:${voice.voiceURI}`,
    name: voice.name,
    lang: voice.lang,
    local: voice.localService,
    engine: 'browser'
  }))
}

function listenForWake(transcript, config, wakeUntil) {
  if (!config.requireWakeWord) return { text: transcript, wakeUntil: 0 }
  if (Date.now() < wakeUntil) return { text: transcript, wakeUntil: 0 }
  const wakeWord = String(config.wakeWord || 'Astras').trim().slice(0, 40)
  if (!wakeWord) return { text: '', wakeUntil: 0 }
  const pattern = wakeWord.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const hit = transcript.match(new RegExp(`(?:^|[\\s,.:;!?])${pattern}(?=$|[\\s,.:;!?])`, 'iu'))
  if (!hit) return { text: '', wakeUntil: 0 }
  const text = transcript.slice(hit.index + hit[0].length).replace(/^[\s,.:;!?-]+/u, '')
  return { text, wakeUntil: text ? 0 : Date.now() + 8000 }
}

function browserNoiseError(error) {
  if (error === 'not-allowed' || error === 'service-not-allowed') return 'A permissão de microfone foi recusada.'
  if (error === 'audio-capture') return 'O navegador não conseguiu acessar o microfone padrão.'
  if (error === 'network') return 'O serviço de reconhecimento do navegador está indisponível.'
  return 'Não foi possível reconhecer a fala no navegador.'
}

export function createVoice({ onTranscript = () => {}, onState = () => {}, onError = () => {} } = {}) {
  let nativeInfo
  let recognition
  let utterance
  let disposed = false
  let generation = 0
  const subscriptions = [
    api.on('voice:transcript', (text) => !disposed && onTranscript(text)),
    api.on('voice:state', (state) => !disposed && onState(state)),
    api.on('voice:error', (message) => !disposed && onError(message))
  ]

  async function list() {
    let nativeError = ''
    try {
      nativeInfo = await api.invoke('voice:list')
    } catch (error) {
      nativeError = error?.message || ''
      nativeInfo = undefined
    }

    const browser = browserVoices()
    const native = nativeInfo?.voices?.map((voice) => ({ ...voice, engine: voice.engine || 'windows' })) ?? []
    return {
      available: Boolean(native.length || browser.length),
      recognition: Boolean(nativeInfo?.recognition || recognitionClass()),
      nativeRecognition: Boolean(nativeInfo?.recognition),
      native: Boolean(nativeInfo?.native),
      voices: [...native, ...browser],
      locales: nativeInfo?.locales ?? [],
      outputs: nativeInfo?.outputs ?? [],
      microphones: nativeInfo?.microphones ?? [],
      deviceSelection: nativeInfo?.deviceSelection || 'default',
      error: nativeError
    }
  }

  function haltBrowser() {
    const wasActive = Boolean(utterance || recognition)
    if (utterance) {
      utterance = undefined
      window.speechSynthesis.cancel()
    }
    if (recognition) {
      const input = recognition
      recognition = undefined
      input.abort()
    }
    if (wasActive && !disposed) onState('idle')
  }

  async function stop() {
    const operation = ++generation
    haltBrowser()
    try {
      await api.invoke('voice:stop')
    } catch {
      // Browser previews can use speech devices without native IPC.
    }
    return operation
  }

  async function speak(text, options = {}) {
    const config = { ...defaultVoice, ...options }
    const phrase = String(text || '').trim().slice(0, 12_000)
    if (!phrase || disposed) return false
    const operation = await stop()
    if (!nativeInfo) await list()
    if (operation !== generation || disposed) return false

    try {
      const voices = window.speechSynthesis?.getVoices() ?? []
      const explicit = config.voiceId?.startsWith('browser:')
        ? voices.find((voice) => `browser:${voice.voiceURI}` === config.voiceId)
        : undefined
      if (config.voiceId?.startsWith('piper:') || (nativeInfo?.available && !explicit)) {
        const result = await api.invoke('voice:speak', { ...config, text: phrase, waitForStart: true })
        return result.ok && operation === generation && !disposed
      }
      const language = config.locale?.toLowerCase() || 'pt-br'
      const local = voices.find((voice) => voice.localService && voice.lang.toLowerCase() === language)
        || voices.find((voice) => voice.localService && voice.lang.toLowerCase().startsWith(language.split('-')[0]))
        || voices.find((voice) => voice.localService)
      const voice = explicit || local
      if (!voice || !window.SpeechSynthesisUtterance) {
        throw new Error('Nenhuma voz local disponível. Instale uma voz no sistema ou selecione uma voz no editor.')
      }
      const response = new window.SpeechSynthesisUtterance(phrase)
      response.voice = voice
      response.lang = voice.lang
      response.rate = Math.min(3, Math.max(0.25, Number(config.rate) || 1))
      response.pitch = Math.min(2, Math.max(0.5, Number(config.pitch) || 1))
      response.volume = Math.min(1, Math.max(0, Number(config.volume) || 0))
      utterance = response
      response.onstart = () => {
        if (utterance !== response) return
        onState('speaking')
      }
      const finish = () => {
        if (utterance !== response) return false
        utterance = undefined
        onState('idle')
        return true
      }
      response.onend = finish
      response.onerror = () => {
        if (finish()) onError('A síntese de voz do navegador não respondeu.')
      }
      window.speechSynthesis.speak(response)
      return true
    } catch (error) {
      if (operation === generation && !disposed) onError(error?.message || 'Não foi possível iniciar a síntese de voz.')
      return false
    }
  }

  async function listen(options = {}) {
    const config = { ...defaultVoice, ...options }
    config.locale ||= defaultVoice.locale
    const operation = await stop()
    if (!nativeInfo) await list()
    if (operation !== generation || disposed) return false

    try {
      const nativeLanguage = nativeInfo?.locales?.some((lang) => lang.toLowerCase() === config.locale.toLowerCase())
      if (nativeLanguage) {
        const result = await api.invoke('voice:listen', { ...config, waitForStart: true })
        return result.ok && operation === generation && !disposed
      }
      const Recognizer = recognitionClass()
      const input = Recognizer ? new Recognizer() : undefined
      const local = input && 'processLocally' in input && await Recognizer.available?.({
        langs: [config.locale], processLocally: true
      }).catch(() => 'unavailable') === 'available'
      if (!input || (!local && !config.allowNetworkRecognition)) {
        throw new Error(`Instale o reconhecimento de fala ${config.locale} no Windows ou habilite o reconhecimento pelo navegador quando disponível.`)
      }
      if (operation !== generation || disposed) return false

      input.lang = config.locale
      input.continuous = Boolean(config.continuous || config.requireWakeWord)
      input.interimResults = false
      if (local) input.processLocally = true
      let wakeUntil = 0
      recognition = input
      input.onstart = () => {
        if (recognition !== input) return
        onState('listening')
      }
      input.onresult = (event) => {
        if (recognition !== input) return
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          const result = event.results[index]
          if (!result.isFinal) continue
          const transcript = result[0].transcript.trim()
          const command = listenForWake(transcript, config, wakeUntil)
          wakeUntil = command.wakeUntil
          if (!command.text) continue
          onTranscript(command.text)
          if (!config.continuous) {
            input.stop()
            break
          }
        }
      }
      input.onerror = (event) => {
        if (recognition === input && !['aborted', 'no-speech'].includes(event.error)) onError(browserNoiseError(event.error))
      }
      input.onend = () => {
        if (recognition !== input) return
        recognition = undefined
        onState('idle')
      }
      try {
        input.start()
      } catch (error) {
        recognition = undefined
        throw error
      }
      return true
    } catch (error) {
      if (operation === generation && !disposed) onError(error?.message || 'Não foi possível iniciar a escuta.')
      return false
    }
  }

  return {
    list,
    speak,
    listen,
    stop,
    unlisten: stop,
    dispose() {
      disposed = true
      void stop()
      for (const unsubscribe of subscriptions) {
        if (typeof unsubscribe === 'function') unsubscribe()
      }
    }
  }
}
