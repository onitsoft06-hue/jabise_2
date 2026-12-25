// AudioWorklet: 마이크 소리를 Gemini가 요구하는 형식(16kHz, 16bit PCM, 모노)으로 바꿔서
// 약 100ms 단위로 메인 스크립트에 전달합니다. (별도 오디오 스레드에서 실행됨)
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.ratio = sampleRate / this.targetRate; // 예: 48000 / 16000 = 3
    this.acc = 0; // 평균을 내기 위한 합계
    this.cnt = 0; // 합계에 들어간 샘플 수
    this.t = 0; // 다음 출력까지 남은 입력 샘플 수(소수 포함)
    this.chunk = new Int16Array(1600); // 1600샘플 = 100ms
    this.n = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      // 입력 샘플들을 모아 평균을 내면서 16kHz로 줄입니다(간단한 다운샘플링).
      this.acc += channel[i];
      this.cnt += 1;
      this.t += 1;
      if (this.t >= this.ratio) {
        this.t -= this.ratio;
        const avg = this.acc / this.cnt;
        this.acc = 0;
        this.cnt = 0;
        // -1~1 실수 → 16비트 정수
        const s = Math.max(-1, Math.min(1, avg));
        this.chunk[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.n === this.chunk.length) {
          this.port.postMessage(this.chunk.buffer.slice(0));
          this.n = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("pcm-capture", PcmCaptureProcessor);

