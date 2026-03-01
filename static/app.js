// Orpheus FASTAPI - Main Application JavaScript
// Note: Template variables will be injected via data attributes on the body element

document.addEventListener('DOMContentLoaded', function() {
  // Global variables
  let wavesurfer;
  let currentAudioBuffer = null;
  let editHistory = [];
  let selectedRegion = null;
  let isProcessingEdit = false;

  // Queue management
  let generationQueue = [];
  let isProcessingQueue = false;
  let queueIdCounter = 0;

  // Character counter
  const textArea = document.getElementById('text');
  const charCount = document.getElementById('char-count');

  textArea.addEventListener('input', function() {
    charCount.textContent = textArea.value.length;
  });

  // Initialize char count
  charCount.textContent = textArea.value.length;

  // Emotion tag insertion
  const emotionTagButtons = document.querySelectorAll('.emotion-tag-btn');
  emotionTagButtons.forEach(button => {
    button.addEventListener('click', function() {
      const tag = this.getAttribute('data-tag');
      const tagText = `<${tag}>`;

      // Get current cursor position
      const startPos = textArea.selectionStart;
      const endPos = textArea.selectionEnd;

      // Insert tag at cursor position
      const textBefore = textArea.value.substring(0, startPos);
      const textAfter = textArea.value.substring(endPos);
      textArea.value = textBefore + tagText + textAfter;

      // Update character count
      charCount.textContent = textArea.value.length;

      // Set cursor position after the inserted tag
      const newCursorPos = startPos + tagText.length;
      textArea.setSelectionRange(newCursorPos, newCursorPos);

      // Focus back on textarea
      textArea.focus();
    });
  });

  // Language selection
  const languageOptions = document.querySelectorAll('.language-option');
  const voiceCards = document.querySelectorAll('.voice-card');

  languageOptions.forEach(option => {
    option.addEventListener('click', function() {
      // Unselect all language options
      languageOptions.forEach(o => o.classList.remove('active'));

      // Select this language option
      this.classList.add('active');

      // Check the radio button
      const radio = this.querySelector('input[type="radio"]');
      radio.checked = true;

      // Get the selected language
      const selectedLanguage = this.getAttribute('data-language');

      // Show/hide voice cards based on language
      let firstVisibleCard = null;

      voiceCards.forEach(card => {
        const cardLanguage = card.getAttribute('data-language');
        if (cardLanguage === selectedLanguage) {
          card.style.display = '';
          if (!firstVisibleCard) {
            firstVisibleCard = card;
          }
        } else {
          card.style.display = 'none';
          // If this hidden card was selected, unselect it
          if (card.classList.contains('active')) {
            card.classList.remove('active');
            const cardRadio = card.querySelector('input[type="radio"]');
            if (cardRadio) {
              cardRadio.checked = false;
            }
          }
        }
      });

      // If no voice card is selected for this language, select the first one
      if (firstVisibleCard && document.querySelectorAll(`.voice-card[data-language="${selectedLanguage}"].active:not([style*="display: none"])`).length === 0) {
        firstVisibleCard.classList.add('active');
        const firstVisibleRadio = firstVisibleCard.querySelector('input[type="radio"]');
        if (firstVisibleRadio) {
          firstVisibleRadio.checked = true;
        }
      }
    });
  });

  // Voice card selection
  voiceCards.forEach(card => {
    card.addEventListener('click', function() {
      // Only allow selection of cards that are visible (not display:none)
      if (this.style.display !== 'none') {
        // Unselect all cards with the same language
        const cardLanguage = this.getAttribute('data-language');
        document.querySelectorAll(`.voice-card[data-language="${cardLanguage}"]`).forEach(c => {
          c.classList.remove('active');
          const radio = c.querySelector('input[type="radio"]');
          if (radio) {
            radio.checked = false;
          }
        });

        // Select this card
        this.classList.add('active');

        // Check the radio button
        const radio = this.querySelector('input[type="radio"]');
        if (radio) {
          radio.checked = true;
        }
      }
    });
  });

  // Speed slider
  const speedSlider = document.getElementById('speed');
  const speedValue = document.getElementById('speed-value');

  speedSlider.addEventListener('input', function() {
    speedValue.textContent = speedSlider.value;
  });

  // Gain slider - will be initialized in setupEditingControls() after audio player is created
  let gainSlider;
  let gainValue;
  let initialGainValue = 1.0;

  // Audio editing functions
  async function loadAudioBuffer(url) {
    const response = await fetch(url);
    const arrayBuffer = await response.arrayBuffer();
    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    return await audioContext.decodeAudioData(arrayBuffer);
  }

  function audioBufferToWav(audioBuffer, applyGain = false, gainSliderElement = null) {
    const numOfChan = audioBuffer.numberOfChannels;
    const length = audioBuffer.length * numOfChan * 2 + 44;
    const buffer = new ArrayBuffer(length);
    const view = new DataView(buffer);
    const channels = [];
    let offset = 0;
    let pos = 0;

    // Get current gain value if applying
    if (!gainSliderElement) {
      gainSliderElement = document.getElementById('gain');
    }
    const gainMultiplier = applyGain && gainSliderElement ? parseFloat(gainSliderElement.value) : 1.0;

    // Write WAV header
    setUint32(0x46464952); // "RIFF"
    setUint32(length - 8); // file length - 8
    setUint32(0x45564157); // "WAVE"
    setUint32(0x20746d66); // "fmt " chunk
    setUint32(16); // length = 16
    setUint16(1); // PCM (uncompressed)
    setUint16(numOfChan);
    setUint32(audioBuffer.sampleRate);
    setUint32(audioBuffer.sampleRate * 2 * numOfChan); // avg. bytes/sec
    setUint16(numOfChan * 2); // block-align
    setUint16(16); // 16-bit
    setUint32(0x61746164); // "data" - chunk
    setUint32(length - pos - 4); // chunk length

    // Write interleaved data
    for (let i = 0; i < audioBuffer.numberOfChannels; i++) {
      channels.push(audioBuffer.getChannelData(i));
    }

    while (pos < length) {
      for (let i = 0; i < numOfChan; i++) {
        let sample = channels[i][offset] * gainMultiplier;
        sample = Math.max(-1, Math.min(1, sample)); // Clamp after gain
        sample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
        view.setInt16(pos, sample, true);
        pos += 2;
      }
      offset++;
    }

    function setUint16(data) {
      view.setUint16(pos, data, true);
      pos += 2;
    }

    function setUint32(data) {
      view.setUint32(pos, data, true);
      pos += 4;
    }

    return new Blob([buffer], { type: 'audio/wav' });
  }

  function deleteRegionFromBuffer(audioBuffer, startTime, endTime) {
    const sampleRate = audioBuffer.sampleRate;
    const numberOfChannels = audioBuffer.numberOfChannels;

    const startSample = Math.floor(startTime * sampleRate);
    const endSample = Math.floor(endTime * sampleRate);
    const newLength = audioBuffer.length - (endSample - startSample);

    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const newBuffer = audioContext.createBuffer(numberOfChannels, newLength, sampleRate);

    for (let channel = 0; channel < numberOfChannels; channel++) {
      const oldData = audioBuffer.getChannelData(channel);
      const newData = newBuffer.getChannelData(channel);

      // Copy data before the deleted region
      for (let i = 0; i < startSample; i++) {
        newData[i] = oldData[i];
      }

      // Copy data after the deleted region
      for (let i = endSample; i < audioBuffer.length; i++) {
        newData[i - (endSample - startSample)] = oldData[i];
      }
    }

    return newBuffer;
  }

  function insertSilenceInBuffer(audioBuffer, startTime, duration) {
    const sampleRate = audioBuffer.sampleRate;
    const numberOfChannels = audioBuffer.numberOfChannels;

    const startSample = Math.floor(startTime * sampleRate);
    const silenceSamples = Math.floor(duration * sampleRate);
    const newLength = audioBuffer.length + silenceSamples;

    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const newBuffer = audioContext.createBuffer(numberOfChannels, newLength, sampleRate);

    for (let channel = 0; channel < numberOfChannels; channel++) {
      const oldData = audioBuffer.getChannelData(channel);
      const newData = newBuffer.getChannelData(channel);

      // Copy data before insertion point
      for (let i = 0; i < startSample; i++) {
        newData[i] = oldData[i];
      }

      // Silence is already 0 (default), so skip

      // Copy data after insertion point
      for (let i = startSample; i < audioBuffer.length; i++) {
        newData[i + silenceSamples] = oldData[i];
      }
    }

    return newBuffer;
  }

  async function updateWaveformFromBuffer(audioBuffer) {
    const blob = audioBufferToWav(audioBuffer);

    // Clear regions before loading new audio
    if (wavesurfer && wavesurfer.regions) {
      wavesurfer.regions.clear();
    }
    selectedRegion = null;

    // Load the new waveform and wait for it to be ready
    return new Promise((resolve) => {
      wavesurfer.once('ready', function() {
        // Update buffer AFTER waveform is loaded
        currentAudioBuffer = audioBuffer;
        console.log(`Waveform updated. New duration: ${audioBuffer.duration.toFixed(3)}s`);

        // Enable download edited button
        document.getElementById('download-edited-btn').disabled = false;

        // Re-enable drag selection after loading
        if (document.getElementById('enable-region-btn').classList.contains('ring-2')) {
          wavesurfer.enableDragSelection({
            color: 'rgba(168, 85, 247, 0.3)'
          });
        }

        resolve();
      });

      wavesurfer.loadBlob(blob);
    });
  }

  // Function to setup wavesurfer region event handlers
  function setupWavesurferRegionHandlers() {
    // Handle region updates
    wavesurfer.on('region-created', function(region) {
      console.log(`Region created: ${region.start.toFixed(3)}s to ${region.end.toFixed(3)}s`);

      // Remove other regions to only allow one at a time
      Object.keys(wavesurfer.regions.list).forEach(id => {
        if (id !== region.id) {
          wavesurfer.regions.list[id].remove();
        }
      });

      selectedRegion = region;
      document.getElementById('delete-region-btn').disabled = false;
      document.getElementById('insert-silence-btn').disabled = false;
    });

    wavesurfer.on('region-update-end', function(region) {
      console.log(`Region updated: ${region.start.toFixed(3)}s to ${region.end.toFixed(3)}s`);
      selectedRegion = region;
    });

    wavesurfer.on('region-removed', function(region) {
      if (selectedRegion && selectedRegion.id === region.id) {
        selectedRegion = null;
        document.getElementById('delete-region-btn').disabled = true;
        document.getElementById('insert-silence-btn').disabled = true;
      }
    });
  }

  // Function to initialize WaveSurfer
  function initWaveSurfer(audioPath) {
    // If wavesurfer already exists, destroy it to prevent memory leaks
    if (wavesurfer) {
      wavesurfer.destroy();
    }

    // Reset state
    selectedRegion = null;
    currentAudioBuffer = null;
    editHistory = [];
    isProcessingEdit = false;

    // Reset UI
    document.getElementById('delete-region-btn').disabled = true;
    document.getElementById('insert-silence-btn').disabled = true;
    document.getElementById('undo-edit-btn').disabled = true;
    document.getElementById('download-edited-btn').disabled = true;
    document.getElementById('enable-region-btn').classList.remove('ring-2', 'ring-purple-400');
    document.getElementById('edit-mode-indicator').textContent = 'Click and drag on waveform to select region';

    // Reset gain slider (only if it exists)
    const gainSliderElement = document.getElementById('gain');
    const gainValueElement = document.getElementById('gain-value');
    if (gainSliderElement && gainValueElement) {
      gainSliderElement.value = 1.0;
      gainValueElement.textContent = '1.0x';
      initialGainValue = 1.0;
    }

    // Create new wavesurfer instance with regions plugin
    wavesurfer = WaveSurfer.create({
      container: '#waveform',
      waveColor: '#38bdf8',
      progressColor: '#0284c7',
      cursorColor: '#0ea5e9',
      barWidth: 3,
      barRadius: 3,
      cursorWidth: 1,
      height: 80,
      barGap: 2,
      responsive: true,
      plugins: [
        WaveSurfer.regions.create({
          regionsMinLength: 0.1,
          dragSelection: false,
          color: 'rgba(168, 85, 247, 0.3)'
        })
      ]
    });

    // Add gain node to audio chain once backend is created
    wavesurfer.on('ready', function() {
      if (wavesurfer.backend && wavesurfer.backend.ac) {
        const audioContext = wavesurfer.backend.ac;
        const gainNode = audioContext.createGain();
        const gainSliderElement = document.getElementById('gain');
        const currentGain = gainSliderElement ? parseFloat(gainSliderElement.value) : 1.0;
        gainNode.gain.value = currentGain;

        // Insert gain node between source and destination
        if (wavesurfer.backend.gainNode) {
          // Already exists, just update value
          wavesurfer.backend.gainNode.gain.value = currentGain;
        } else {
          // Create and insert into audio chain
          wavesurfer.backend.gainNode = gainNode;
          wavesurfer.backend.setFilter(gainNode);
        }
      }
    });

    // Setup region event handlers
    setupWavesurferRegionHandlers();

    wavesurfer.load('/' + audioPath);

    // Use 'once' instead of 'on' to only run this on initial load, not on every blob load
    wavesurfer.once('ready', function() {
      const duration = wavesurfer.getDuration();
      const minutes = Math.floor(duration / 60);
      const seconds = Math.floor(duration % 60);
      document.getElementById('audio-duration').textContent =
        `${minutes}:${seconds < 10 ? '0' + seconds : seconds}`;

      // Load audio buffer for editing (only on initial load)
      loadAudioBuffer('/' + audioPath).then(buffer => {
        currentAudioBuffer = buffer;
        editHistory = [buffer];
        console.log(`Initial audio buffer loaded: ${buffer.duration.toFixed(3)}s`);
      });
    });

    // Handle audio finishing - switch back to Play button
    wavesurfer.on('finish', function() {
      const playBtn = document.getElementById('play-btn');
      playBtn.innerHTML = `
        <svg class="h-5 w-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
          <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clip-rule="evenodd" />
        </svg>
        Play
      `;
    });

    // Handle window resize to adjust waveform
    window.addEventListener('resize', function() {
      if (wavesurfer) {
        wavesurfer.drawBuffer();
      }
    });

    // Play button
    const playBtn = document.getElementById('play-btn');
    playBtn.addEventListener('click', function() {
      wavesurfer.playPause();

      if (wavesurfer.isPlaying()) {
        playBtn.innerHTML = `
          <svg class="h-5 w-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
            <path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zM7 8a1 1 0 00-1 1v2a1 1 0 001 1h6a1 1 0 001-1V9a1 1 0 00-1-1H7z" clip-rule="evenodd" />
          </svg>
          Pause
        `;
      } else {
        playBtn.innerHTML = `
          <svg class="h-5 w-5 mr-2" fill="currentColor" viewBox="0 0 20 20">
            <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clip-rule="evenodd" />
          </svg>
          Play
        `;
      }
    });
  }

  // Function to create and add the audio player to the DOM
  function createAudioPlayer(response) {
    const container = document.getElementById('audio-player-container');
    const template = document.getElementById('audio-player-template');

    // Clone the template
    const audioPlayer = template.content.cloneNode(true);

    // Clear previous player if exists
    container.innerHTML = '';

    // Add the new player
    container.appendChild(audioPlayer);

    // Set values
    document.getElementById('voice-name').textContent = response.voice.charAt(0).toUpperCase() + response.voice.slice(1);
    document.getElementById('generation-time').textContent = response.generation_time;
    document.getElementById('download-link').href = '/' + response.output_file;

    // Initialize waveform
    initWaveSurfer(response.output_file);

    // Setup editing controls every time (buttons are recreated from template)
    setupEditingControls();
  }

  // Queue processing functions
  function updateQueueUI() {
    const queueList = document.getElementById('queue-list');

    if (generationQueue.length === 0) {
      queueList.innerHTML = '<p class="text-sm text-purple-300">No generations queued</p>';
      return;
    }

    // Don't rebuild entire UI, just update what's needed
  }

  function updateQueueStatus() {
    const queueStatus = document.getElementById('queue-status');
    const queueCurrent = document.getElementById('queue-current');
    const queueTotal = document.getElementById('queue-total');

    if (isProcessingQueue) {
      queueStatus.classList.remove('hidden');

      // Count all queue items by their status
      const allItems = document.querySelectorAll('.queue-item');
      let totalItems = 0;
      let completedItems = 0;

      allItems.forEach(item => {
        const statusEl = item.querySelector('.queue-item-status');
        if (statusEl) {
          totalItems++;
          const status = statusEl.textContent.trim();
          if (status === 'Completed' || status === 'Failed') {
            completedItems++;
          }
        }
      });

      queueCurrent.textContent = completedItems;
      queueTotal.textContent = totalItems;
    } else {
      queueStatus.classList.add('hidden');
    }
  }

  function createQueueItem(queueData) {
    const template = document.getElementById('queue-item-template');
    const queueItem = template.content.cloneNode(true);
    const container = queueItem.querySelector('.queue-item');

    container.dataset.queueId = queueData.id;

    // Set text and voice
    queueItem.querySelector('.queue-item-text').textContent = queueData.text.substring(0, 80) + (queueData.text.length > 80 ? '...' : '');
    queueItem.querySelector('.queue-item-voice').textContent = `Voice: ${queueData.voice.charAt(0).toUpperCase() + queueData.voice.slice(1)}`;

    // Set status
    const statusEl = queueItem.querySelector('.queue-item-status');
    statusEl.textContent = 'Pending';
    statusEl.classList.add('bg-yellow-600', 'text-white');

    return queueItem;
  }

  function initQueueItemWaveform(queueItemEl, data) {
    const waveformContainer = queueItemEl.querySelector('.queue-item-waveform');
    const uniqueId = 'waveform-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
    waveformContainer.id = uniqueId;

    // Create wavesurfer instance for this queue item
    const ws = WaveSurfer.create({
      container: '#' + uniqueId,
      waveColor: '#38bdf8',
      progressColor: '#0284c7',
      cursorColor: '#0ea5e9',
      barWidth: 2,
      barRadius: 2,
      cursorWidth: 1,
      height: 60,
      barGap: 2,
      responsive: true,
      plugins: [
        WaveSurfer.regions.create({
          regionsMinLength: 0.1,
          dragSelection: false,
          color: 'rgba(168, 85, 247, 0.3)'
        })
      ]
    });

    // Store data for this item
    const itemData = {
      wavesurfer: ws,
      audioBuffer: null,
      editHistory: [],
      selectedRegion: null,
      initialGain: 1.0,
      outputFile: data.output_file,
      voice: data.voice,
      generationTime: data.generation_time
    };

    // Add gain node to audio chain - use 'on' not 'once' so it works for blob loads too
    ws.on('ready', function() {
      if (ws.backend && ws.backend.ac) {
        const audioContext = ws.backend.ac;
        const gainNode = audioContext.createGain();
        const gainSlider = queueItemEl.querySelector('.queue-item-gain');
        const currentGain = gainSlider ? parseFloat(gainSlider.value) : 1.0;
        gainNode.gain.value = currentGain;

        // Insert gain node into audio chain
        if (ws.backend.gainNode) {
          // Already exists, just update value
          ws.backend.gainNode.gain.value = currentGain;
        } else {
          // Create and insert into audio chain
          ws.backend.gainNode = gainNode;
          ws.backend.setFilter(gainNode);
        }
      }
    });

    ws.load('/' + data.output_file);

    // Use 'once' for one-time initialization
    ws.once('ready', function() {
      const duration = ws.getDuration();
      const minutes = Math.floor(duration / 60);
      const seconds = Math.floor(duration % 60);
      queueItemEl.querySelector('.queue-item-duration').textContent =
        `${minutes}:${seconds < 10 ? '0' + seconds : seconds}`;
      queueItemEl.querySelector('.queue-item-gen-time').textContent = data.generation_time;

      // Load audio buffer
      loadAudioBuffer('/' + data.output_file).then(buffer => {
        itemData.audioBuffer = buffer;
        // Don't initialize editHistory here - it starts empty
        // editHistory will be populated as edits are made
      });
    });

    // Setup controls for this queue item
    setupQueueItemControls(queueItemEl, itemData);

    // Set download link
    queueItemEl.querySelector('.queue-item-download').href = '/' + data.output_file;
  }

  function setupQueueItemControls(queueItemEl, itemData) {
    const ws = itemData.wavesurfer;

    // Play/Pause
    const playBtn = queueItemEl.querySelector('.queue-item-play');
    playBtn.addEventListener('click', function() {
      ws.playPause();
      if (ws.isPlaying()) {
        playBtn.innerHTML = `
          <svg class="h-4 w-4 mr-1" fill="currentColor" viewBox="0 0 20 20">
            <path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zM7 8a1 1 0 00-1 1v2a1 1 0 001 1h6a1 1 0 001-1V9a1 1 0 00-1-1H7z" clip-rule="evenodd" />
          </svg>
          Pause
        `;
      } else {
        playBtn.innerHTML = `
          <svg class="h-4 w-4 mr-1" fill="currentColor" viewBox="0 0 20 20">
            <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clip-rule="evenodd" />
          </svg>
          Play
        `;
      }
    });

    ws.on('finish', function() {
      playBtn.innerHTML = `
        <svg class="h-4 w-4 mr-1" fill="currentColor" viewBox="0 0 20 20">
          <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clip-rule="evenodd" />
        </svg>
        Play
      `;
    });

    // Gain control
    const gainSlider = queueItemEl.querySelector('.queue-item-gain');
    const gainValue = queueItemEl.querySelector('.queue-item-gain-value');
    gainSlider.addEventListener('input', function() {
      gainValue.textContent = gainSlider.value + 'x';
      if (ws.backend && ws.backend.gainNode) {
        ws.backend.gainNode.gain.value = parseFloat(gainSlider.value);
      }
      if (parseFloat(gainSlider.value) !== itemData.initialGain && itemData.audioBuffer) {
        queueItemEl.querySelector('.queue-item-download-edited').disabled = false;
      }
    });

    // Region controls
    const enableRegionBtn = queueItemEl.querySelector('.queue-item-enable-region');
    enableRegionBtn.addEventListener('click', function() {
      ws.enableDragSelection({
        color: 'rgba(168, 85, 247, 0.3)'
      });
      this.classList.add('ring-2', 'ring-purple-400');
    });

    // Region event handlers
    ws.on('region-created', function(region) {
      Object.keys(ws.regions.list).forEach(id => {
        if (id !== region.id) {
          ws.regions.list[id].remove();
        }
      });
      itemData.selectedRegion = region;
      queueItemEl.querySelector('.queue-item-delete-region').disabled = false;
      queueItemEl.querySelector('.queue-item-insert-silence').disabled = false;
    });

    ws.on('region-update-end', function(region) {
      itemData.selectedRegion = region;
    });

    ws.on('region-removed', function(region) {
      if (itemData.selectedRegion && itemData.selectedRegion.id === region.id) {
        itemData.selectedRegion = null;
        queueItemEl.querySelector('.queue-item-delete-region').disabled = true;
        queueItemEl.querySelector('.queue-item-insert-silence').disabled = true;
      }
    });

    // Delete region
    queueItemEl.querySelector('.queue-item-delete-region').addEventListener('click', async function() {
      if (!itemData.selectedRegion || !itemData.audioBuffer) return;

      itemData.editHistory.push(itemData.audioBuffer);
      const newBuffer = deleteRegionFromBuffer(itemData.audioBuffer, itemData.selectedRegion.start, itemData.selectedRegion.end);
      await updateQueueItemWaveform(queueItemEl, itemData, newBuffer);
      queueItemEl.querySelector('.queue-item-undo').disabled = false;
    });

    // Insert silence
    queueItemEl.querySelector('.queue-item-insert-silence').addEventListener('click', async function() {
      if (!itemData.selectedRegion || !itemData.audioBuffer) return;

      const duration = prompt('Enter silence duration in seconds:', '1.0');
      if (!duration || isNaN(parseFloat(duration))) return;

      itemData.editHistory.push(itemData.audioBuffer);
      const newBuffer = insertSilenceInBuffer(itemData.audioBuffer, itemData.selectedRegion.start, parseFloat(duration));
      await updateQueueItemWaveform(queueItemEl, itemData, newBuffer);
      queueItemEl.querySelector('.queue-item-undo').disabled = false;
    });

    // Clear regions
    queueItemEl.querySelector('.queue-item-clear-regions').addEventListener('click', function() {
      if (ws && ws.regions) {
        ws.regions.clear();
        itemData.selectedRegion = null;
        queueItemEl.querySelector('.queue-item-delete-region').disabled = true;
        queueItemEl.querySelector('.queue-item-insert-silence').disabled = true;
      }
    });

    // Undo
    queueItemEl.querySelector('.queue-item-undo').addEventListener('click', async function() {
      if (itemData.editHistory.length > 0) {
        const previousBuffer = itemData.editHistory.pop();
        await updateQueueItemWaveform(queueItemEl, itemData, previousBuffer);
        if (itemData.editHistory.length === 0) {
          this.disabled = true;
          queueItemEl.querySelector('.queue-item-download-edited').disabled = true;
        }
      }
    });

    // Download edited
    queueItemEl.querySelector('.queue-item-download-edited').addEventListener('click', function() {
      if (!itemData.audioBuffer) return;
      const gainSlider = queueItemEl.querySelector('.queue-item-gain');
      const blob = audioBufferToWav(itemData.audioBuffer, true, gainSlider);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      const currentGainValue = parseFloat(gainSlider.value);
      const gainSuffix = currentGainValue !== 1.0 ? `-gain${currentGainValue}x` : '';
      a.download = `edited-audio${gainSuffix}.wav`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 100);
    });

    // Remove item
    queueItemEl.querySelector('.queue-item-remove').addEventListener('click', function() {
      if (ws) ws.destroy();
      queueItemEl.remove();

      // Check if queue is empty
      const queueList = document.getElementById('queue-list');
      if (queueList.querySelectorAll('.queue-item').length === 0) {
        queueList.innerHTML = '<p class="text-sm text-purple-300">No generations queued</p>';
      }
    });
  }

  async function updateQueueItemWaveform(queueItemEl, itemData, audioBuffer) {
    const blob = audioBufferToWav(audioBuffer);

    if (itemData.wavesurfer && itemData.wavesurfer.regions) {
      itemData.wavesurfer.regions.clear();
    }
    itemData.selectedRegion = null;

    return new Promise((resolve) => {
      itemData.wavesurfer.once('ready', function() {
        itemData.audioBuffer = audioBuffer;
        queueItemEl.querySelector('.queue-item-download-edited').disabled = false;

        // Gain node is automatically re-added by the ws.on('ready') handler

        if (queueItemEl.querySelector('.queue-item-enable-region').classList.contains('ring-2')) {
          itemData.wavesurfer.enableDragSelection({
            color: 'rgba(168, 85, 247, 0.3)'
          });
        }
        resolve();
      });

      itemData.wavesurfer.loadBlob(blob);
    });
  }

  async function processQueue() {
    if (isProcessingQueue || generationQueue.length === 0) return;

    isProcessingQueue = true;
    updateQueueStatus();

    while (generationQueue.length > 0) {
      const queueData = generationQueue[0];
      const queueItemEl = document.querySelector(`[data-queue-id="${queueData.id}"]`);

      if (queueItemEl) {
        // Update status to processing
        const statusEl = queueItemEl.querySelector('.queue-item-status');
        statusEl.textContent = 'Generating';
        statusEl.classList.remove('bg-yellow-600');
        statusEl.classList.add('bg-blue-600');

        // Show loading spinner
        queueItemEl.querySelector('.queue-item-loading').classList.remove('hidden');
      }

      try {
        const response = await fetch('/speak', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            text: queueData.text,
            voice: queueData.voice
          })
        });

        if (!response.ok) {
          throw new Error('Failed to generate speech');
        }

        const data = await response.json();

        // Update queue item with result
        if (queueItemEl) {
          // Hide loading, show player
          queueItemEl.querySelector('.queue-item-loading').classList.add('hidden');
          queueItemEl.querySelector('.queue-item-player').classList.remove('hidden');

          // Update status
          const statusEl = queueItemEl.querySelector('.queue-item-status');
          statusEl.textContent = 'Completed';
          statusEl.classList.remove('bg-blue-600');
          statusEl.classList.add('bg-green-600');

          // Show remove button
          queueItemEl.querySelector('.queue-item-remove').classList.remove('hidden');

          // Initialize waveform for this item
          initQueueItemWaveform(queueItemEl, data);
        }

        updateQueueStatus();

      } catch (error) {
        console.error('Error generating speech:', error);

        if (queueItemEl) {
          const statusEl = queueItemEl.querySelector('.queue-item-status');
          statusEl.textContent = 'Failed';
          statusEl.classList.remove('bg-blue-600');
          statusEl.classList.add('bg-red-600');

          queueItemEl.querySelector('.queue-item-loading').classList.add('hidden');
          queueItemEl.querySelector('.queue-item-remove').classList.remove('hidden');
        }

        updateQueueStatus();
      }

      // Remove from queue
      generationQueue.shift();
    }

    isProcessingQueue = false;
    updateQueueStatus();
  }

  // Form submission handler
  const form = document.getElementById('tts-form');
  form.addEventListener('submit', async function(event) {
    // Prevent default form submission
    event.preventDefault();

    // Get form data
    const text = document.getElementById('text').value;
    const voice = document.querySelector('input[name="voice"]:checked').value;

    if (!text.trim()) {
      alert('Please enter some text to generate speech');
      return;
    }

    // Add to queue
    const queueData = {
      id: queueIdCounter++,
      text: text,
      voice: voice
    };

    generationQueue.push(queueData);

    // Add queue item to UI
    const queueList = document.getElementById('queue-list');
    if (queueList.querySelector('p')) {
      queueList.innerHTML = '';
    }
    queueList.appendChild(createQueueItem(queueData));

    // Start processing queue
    processQueue();
  });

  // Check for initial audio player from template
  const initialAudioData = document.body.dataset.initialAudio;
  if (initialAudioData) {
    try {
      const audioData = JSON.parse(initialAudioData);
      createAudioPlayer(audioData);
    } catch (e) {
      console.error('Failed to parse initial audio data:', e);
    }
  }

  // Configuration management
  async function loadConfigValues() {
    try {
      const response = await fetch('/get_config');
      if (!response.ok) {
        throw new Error('Failed to load configuration');
      }

      const config = await response.json();

      // Populate form fields with config values
      document.querySelectorAll('input[name^="ORPHEUS_"]').forEach(input => {
        const name = input.name;
        if (config[name] !== undefined) {
          input.value = config[name];
        }
      });

      console.log('Configuration loaded successfully');
    } catch (error) {
      console.error('Error loading configuration:', error);
    }
  }

  // Save configuration
  async function saveConfiguration() {
    const configData = {};

    // Collect values from all configuration inputs
    document.querySelectorAll('input[name^="ORPHEUS_"]').forEach(input => {
      configData[input.name] = input.value;
    });

    try {
      const response = await fetch('/save_config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(configData)
      });

      if (!response.ok) {
        throw new Error('Failed to save configuration');
      }

      const result = await response.json();

      // Show success message
      const statusElem = document.getElementById('config-status');
      statusElem.textContent = result.message;
      statusElem.classList.remove('hidden');
      statusElem.classList.add('text-green-400');

      // Hide message after 5 seconds
      setTimeout(() => {
        statusElem.classList.add('hidden');
      }, 5000);

    } catch (error) {
      console.error('Error saving configuration:', error);

      // Show error message
      const statusElem = document.getElementById('config-status');
      statusElem.textContent = 'Error saving configuration. Please try again.';
      statusElem.classList.remove('hidden');
      statusElem.classList.add('text-red-400');

      // Hide message after 5 seconds
      setTimeout(() => {
        statusElem.classList.add('hidden');
      }, 5000);
    }
  }

  // Function to restart the server
  async function restartServer() {
    const restartBtn = document.getElementById('restart-server-btn');
    restartBtn.disabled = true;
    restartBtn.textContent = 'Restarting...';

    try {
      const response = await fetch('/restart_server', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error('Failed to restart server');
      }

      const result = await response.json();

      // Show server restarting message and overlay
      const statusElem = document.getElementById('config-status');
      statusElem.textContent = result.message;
      statusElem.classList.remove('hidden');
      statusElem.classList.add('text-yellow-400');

      // Show loading overlay with different message
      const loadingOverlay = document.getElementById('loading-overlay');
      loadingOverlay.querySelector('p').textContent = 'Server is restarting...';
      loadingOverlay.classList.remove('hidden');

      // Poll for server readiness, then do a complete page reload with cache busting
      function checkServerReady() {
        console.log("Checking if server is ready...");
        fetch('/get_config?cache=' + Date.now(), {
          cache: 'no-store',
          headers: { 'pragma': 'no-cache' }
        })
          .then(response => {
            if (response.ok) {
              console.log("Server is up and running, forcing complete page reload");
              // Force a complete reload with cache busting
              window.location = window.location.pathname + '?t=' + Date.now();
            } else {
              console.log("Server not ready yet, status: " + response.status);
              setTimeout(checkServerReady, 1000);
            }
          })
          .catch(error => {
            console.log("Server not responding yet, waiting...");
            setTimeout(checkServerReady, 1000);
          });
      }

      // Start checking after initial delay
      setTimeout(checkServerReady, 2000);

    } catch (error) {
      console.error('Error restarting server:', error);

      // Show error message
      const statusElem = document.getElementById('config-status');
      statusElem.textContent = 'Error restarting server. Please try again.';
      statusElem.classList.remove('hidden');
      statusElem.classList.add('text-red-400');

      // Reset button
      restartBtn.disabled = false;
      restartBtn.textContent = 'Restart Server';
    }
  }

  // Add event listeners
  document.getElementById('save-config-btn').addEventListener('click', function() {
    saveConfiguration();
    // Show restart button after saving
    const restartBtn = document.getElementById('restart-server-btn');
    restartBtn.classList.remove('hidden');
  });

  document.getElementById('restart-server-btn').addEventListener('click', restartServer);

  // Load configuration values when page loads
  loadConfigValues();

  // Session management
  let activeSessionId = null;

  // Load sessions list
  async function loadSessions() {
    try {
      const response = await fetch('/sessions');
      if (!response.ok) throw new Error('Failed to load sessions');

      const data = await response.json();
      const sessionList = document.getElementById('session-list');

      if (data.sessions.length === 0) {
        sessionList.innerHTML = '<p class="text-sm text-purple-300">No sessions saved yet</p>';
        return;
      }

      sessionList.innerHTML = '';
      data.sessions.forEach(session => {
        const sessionItem = document.createElement('div');
        sessionItem.className = 'flex items-center justify-between p-3 bg-dark-700 rounded-md hover:bg-dark-600 transition-colors';
        sessionItem.draggable = true;
        sessionItem.dataset.sessionId = session.id;
        sessionItem.dataset.encodedId = session.encoded_id;

        const modifiedDate = new Date(session.modified * 1000).toLocaleString();

        sessionItem.innerHTML = `
          <div class="flex items-center space-x-2 flex-1 min-w-0">
            <div class="drag-handle cursor-move text-purple-400 hover:text-purple-300 p-1 flex-shrink-0" title="Drag to reorder">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 8h16M4 16h16"></path>
              </svg>
            </div>
            <div class="flex-1 cursor-pointer load-session-trigger min-w-0">
              <span class="text-white font-medium">${session.id}</span>
              <span class="text-xs text-purple-300 ml-2">${modifiedDate}</span>
            </div>
          </div>
          <div class="flex space-x-2 flex-shrink-0">
            <button class="delete-session-btn text-red-400 hover:text-red-300 p-1" data-session-id="${session.id}" title="Delete session">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path>
              </svg>
            </button>
          </div>
        `;

        sessionList.appendChild(sessionItem);
      });

      // Add event listeners
      // Click anywhere on session item to load it
      document.querySelectorAll('#session-list > div[draggable="true"]').forEach(item => {
        item.addEventListener('click', function(e) {
          // Don't trigger if clicking on drag handle or delete button
          if (e.target.closest('.drag-handle') || e.target.closest('.delete-session-btn')) {
            return;
          }
          loadSession(this.dataset.encodedId, this.dataset.sessionId);
        });
      });

      document.querySelectorAll('.delete-session-btn').forEach(btn => {
        btn.addEventListener('click', function(e) {
          e.stopPropagation();
          const parent = this.closest('[data-encoded-id]');
          deleteSession(parent.dataset.encodedId, parent.dataset.sessionId);
        });
      });

      // Add drag and drop event listeners
      setupDragAndDrop();

    } catch (error) {
      console.error('Error loading sessions:', error);
    }
  }

  // Drag and drop functionality
  let draggedElement = null;

  function setupDragAndDrop() {
    const sessionItems = document.querySelectorAll('#session-list > div[draggable="true"]');

    sessionItems.forEach(item => {
      item.addEventListener('dragstart', handleDragStart);
      item.addEventListener('dragover', handleDragOver);
      item.addEventListener('drop', handleDrop);
      item.addEventListener('dragend', handleDragEnd);
      item.addEventListener('dragenter', handleDragEnter);
      item.addEventListener('dragleave', handleDragLeave);
    });
  }

  function handleDragStart(e) {
    draggedElement = this;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/html', this.innerHTML);
    this.classList.add('opacity-50');
  }

  function handleDragOver(e) {
    if (e.preventDefault) {
      e.preventDefault();
    }
    e.dataTransfer.dropEffect = 'move';
    return false;
  }

  function handleDragEnter(e) {
    if (this !== draggedElement) {
      this.classList.add('border-2', 'border-primary-500');
    }
  }

  function handleDragLeave(e) {
    this.classList.remove('border-2', 'border-primary-500');
  }

  function handleDrop(e) {
    if (e.stopPropagation) {
      e.stopPropagation();
    }

    this.classList.remove('border-2', 'border-primary-500');

    if (draggedElement !== this) {
      // Get all session items
      const sessionList = document.getElementById('session-list');
      const items = Array.from(sessionList.querySelectorAll('div[draggable="true"]'));

      const draggedIndex = items.indexOf(draggedElement);
      const targetIndex = items.indexOf(this);

      // Reorder in DOM
      if (draggedIndex < targetIndex) {
        this.parentNode.insertBefore(draggedElement, this.nextSibling);
      } else {
        this.parentNode.insertBefore(draggedElement, this);
      }

      // Save new order to backend
      saveSessionOrder();
    }

    return false;
  }

  function handleDragEnd(e) {
    this.classList.remove('opacity-50');

    // Remove all drag styling
    document.querySelectorAll('#session-list > div[draggable="true"]').forEach(item => {
      item.classList.remove('border-2', 'border-primary-500', 'opacity-50');
    });
  }

  async function saveSessionOrder() {
    const sessionList = document.getElementById('session-list');
    const items = Array.from(sessionList.querySelectorAll('div[draggable="true"]'));
    const order = items.map(item => item.dataset.encodedId);

    try {
      const response = await fetch('/sessions/reorder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ order })
      });

      if (!response.ok) {
        console.error('Failed to save session order');
      }
    } catch (error) {
      console.error('Error saving session order:', error);
    }
  }

  // Load a session
  async function loadSession(encodedId, displayName) {
    try {
      const response = await fetch(`/sessions/${encodedId}`);
      if (!response.ok) throw new Error('Failed to load session');

      const data = await response.json();

      // Set the text area
      textArea.value = data.prompt;
      charCount.textContent = textArea.value.length;

      // Set the voice
      const voiceCard = document.querySelector(`.voice-card[data-voice="${data.voice}"]`);
      if (voiceCard) {
        // Get the language of this voice
        const voiceLanguage = voiceCard.dataset.language;

        // Switch to that language
        const languageOption = document.querySelector(`.language-option[data-language="${voiceLanguage}"]`);
        if (languageOption) {
          languageOption.click();
        }

        // Select the voice
        voiceCard.click();
      }

      // Set active session (use display name for UI)
      activeSessionId = displayName;
      document.getElementById('active-session-name').textContent = displayName;
      document.getElementById('active-session-indicator').classList.remove('hidden');

    } catch (error) {
      console.error('Error loading session:', error);
      alert('Failed to load session');
    }
  }

  // Delete a session
  async function deleteSession(encodedId, displayName) {
    if (!confirm(`Delete session "${displayName}"?`)) return;

    try {
      const response = await fetch(`/sessions/${encodedId}`, {
        method: 'DELETE'
      });
      if (!response.ok) throw new Error('Failed to delete session');

      // Reload sessions
      loadSessions();

      // Clear active session if it was deleted
      if (activeSessionId === displayName) {
        activeSessionId = null;
        document.getElementById('active-session-indicator').classList.add('hidden');
      }

    } catch (error) {
      console.error('Error deleting session:', error);
      alert('Failed to delete session');
    }
  }

  // Save session modal handlers
  document.getElementById('save-session-btn').addEventListener('click', function() {
    const text = textArea.value.trim();
    if (!text) {
      alert('Please enter some text before saving a session');
      return;
    }

    // Pre-fill with active session name if updating
    if (activeSessionId) {
      document.getElementById('session-name-input').value = activeSessionId;
    } else {
      document.getElementById('session-name-input').value = '';
    }

    document.getElementById('save-session-modal').classList.remove('hidden');
    document.getElementById('session-name-input').focus();
  });

  document.getElementById('cancel-save-session').addEventListener('click', function() {
    document.getElementById('save-session-modal').classList.add('hidden');
  });

  document.getElementById('confirm-save-session').addEventListener('click', async function() {
    const sessionName = document.getElementById('session-name-input').value.trim();
    if (!sessionName) {
      alert('Please enter a session name');
      return;
    }

    const text = textArea.value;
    const voiceElement = document.querySelector('input[name="voice"]:checked');

    if (!voiceElement) {
      alert('Please select a voice before saving the session');
      return;
    }

    const voice = voiceElement.value;

    try {
      const response = await fetch('/sessions/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          session_id: sessionName,
          prompt: text,
          voice: voice
        })
      });

      if (!response.ok) {
        // Try to get error details from response
        let errorMessage = 'Failed to save session';
        try {
          const errorData = await response.json();
          if (errorData.message) {
            errorMessage = errorData.message;
          }
        } catch (e) {
          // If we can't parse the error, use status text
          errorMessage = `Failed to save session: ${response.status} ${response.statusText}`;
        }
        throw new Error(errorMessage);
      }

      const result = await response.json();

      // Set as active session
      activeSessionId = sessionName;
      document.getElementById('active-session-name').textContent = sessionName;
      document.getElementById('active-session-indicator').classList.remove('hidden');

      // Close modal
      document.getElementById('save-session-modal').classList.add('hidden');

      // Reload sessions
      loadSessions();

    } catch (error) {
      console.error('Error saving session:', error);
      alert(error.message || 'Failed to save session. Please try again.');
    }
  });

  // Allow Enter key to save in modal
  document.getElementById('session-name-input').addEventListener('keypress', function(e) {
    if (e.key === 'Enter') {
      document.getElementById('confirm-save-session').click();
    }
  });

  // Load sessions on page load
  loadSessions();

  // Clear completed button
  document.getElementById('clear-completed-btn').addEventListener('click', function() {
    const queueList = document.getElementById('queue-list');
    const completedItems = queueList.querySelectorAll('.queue-item');

    completedItems.forEach(item => {
      const statusEl = item.querySelector('.queue-item-status');
      if (statusEl && statusEl.textContent === 'Completed') {
        item.remove();
      }
    });

    // Check if queue is empty
    if (queueList.querySelectorAll('.queue-item').length === 0) {
      queueList.innerHTML = '<p class="text-sm text-purple-300">No generations queued</p>';
    }

    // Update queue status in case it's still processing
    updateQueueStatus();
  });

  // Function to setup audio editing controls (called after audio player is created)
  function setupEditingControls() {
    // Initialize gain slider
    gainSlider = document.getElementById('gain');
    gainValue = document.getElementById('gain-value');
    initialGainValue = 1.0;

    gainSlider.addEventListener('input', function() {
      gainValue.textContent = gainSlider.value + 'x';
      if (wavesurfer && wavesurfer.backend && wavesurfer.backend.gainNode) {
        wavesurfer.backend.gainNode.gain.value = parseFloat(gainSlider.value);
      }

      // Enable "Download Edited" button if gain differs from initial value and audio exists
      const downloadEditedBtn = document.getElementById('download-edited-btn');
      if (downloadEditedBtn && currentAudioBuffer) {
        const currentGain = parseFloat(gainSlider.value);
        if (currentGain !== initialGainValue) {
          downloadEditedBtn.disabled = false;
        }
      }
    });

    document.getElementById('enable-region-btn').addEventListener('click', function() {
      console.log('Enable region button clicked, wavesurfer exists:', !!wavesurfer);
      console.log('Wavesurfer has regions:', wavesurfer && !!wavesurfer.regions);

      if (wavesurfer && wavesurfer.regions) {
        console.log('Enabling drag selection...');
        wavesurfer.enableDragSelection({
          color: 'rgba(168, 85, 247, 0.3)'
        });

        this.classList.add('ring-2', 'ring-purple-400');
        document.getElementById('edit-mode-indicator').textContent = 'Region selection enabled - drag on waveform';
      } else {
        console.error('Cannot enable region selection - wavesurfer not ready');
      }
    });

    document.getElementById('delete-region-btn').addEventListener('click', async function() {
      if (!selectedRegion || !currentAudioBuffer || isProcessingEdit) return;

      isProcessingEdit = true;
      const startTime = selectedRegion.start;
      const endTime = selectedRegion.end;

      // Store the buffer we're about to modify
      const bufferToModify = currentAudioBuffer;

      console.log(`Deleting region from ${startTime.toFixed(3)}s to ${endTime.toFixed(3)}s`);
      console.log(`Current buffer duration BEFORE edit: ${bufferToModify.duration.toFixed(3)}s`);

      // Save current state to history BEFORE modification
      editHistory.push(bufferToModify);
      document.getElementById('undo-edit-btn').disabled = false;

      // Delete region
      const newBuffer = deleteRegionFromBuffer(bufferToModify, startTime, endTime);
      console.log(`New buffer duration after deletion: ${newBuffer.duration.toFixed(3)}s`);

      // Wait for the update to complete before allowing next edit
      await updateWaveformFromBuffer(newBuffer);
      console.log(`Current buffer AFTER update: ${currentAudioBuffer.duration.toFixed(3)}s`);

      isProcessingEdit = false;
    });

    document.getElementById('insert-silence-btn').addEventListener('click', async function() {
      if (!selectedRegion || !currentAudioBuffer || isProcessingEdit) return;

      // Prompt for silence duration
      const duration = prompt('Enter silence duration in seconds:', '1.0');
      if (!duration || isNaN(parseFloat(duration))) return;

      isProcessingEdit = true;
      const silenceDuration = parseFloat(duration);
      const insertPosition = selectedRegion.start;

      // Store the buffer we're about to modify
      const bufferToModify = currentAudioBuffer;

      console.log(`Inserting ${silenceDuration}s of silence at ${insertPosition.toFixed(3)}s`);
      console.log(`Current buffer duration BEFORE edit: ${bufferToModify.duration.toFixed(3)}s`);

      // Save current state to history BEFORE modification
      editHistory.push(bufferToModify);
      document.getElementById('undo-edit-btn').disabled = false;

      // Insert silence
      const newBuffer = insertSilenceInBuffer(bufferToModify, insertPosition, silenceDuration);
      console.log(`New buffer duration after insertion: ${newBuffer.duration.toFixed(3)}s`);

      // Wait for the update to complete before allowing next edit
      await updateWaveformFromBuffer(newBuffer);
      console.log(`Current buffer AFTER update: ${currentAudioBuffer.duration.toFixed(3)}s`);

      isProcessingEdit = false;
    });

    document.getElementById('clear-regions-btn').addEventListener('click', function() {
      if (wavesurfer && wavesurfer.regions) {
        wavesurfer.regions.clear();
        selectedRegion = null;
        document.getElementById('delete-region-btn').disabled = true;
        document.getElementById('insert-silence-btn').disabled = true;
      }
    });

    document.getElementById('undo-edit-btn').addEventListener('click', async function() {
      if (editHistory.length > 1) {
        // Remove current state
        editHistory.pop();
        // Get previous state
        const previousBuffer = editHistory[editHistory.length - 1];
        await updateWaveformFromBuffer(previousBuffer);

        // Disable undo if no more history
        if (editHistory.length <= 1) {
          this.disabled = true;
          document.getElementById('download-edited-btn').disabled = true;
        }
      }
    });

    document.getElementById('download-edited-btn').addEventListener('click', function() {
      if (!currentAudioBuffer) return;

      const blob = audioBufferToWav(currentAudioBuffer, true); // Apply gain
      const url = URL.createObjectURL(blob);

      // Create temporary download link
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      const gainSliderElement = document.getElementById('gain');
      const currentGainValue = gainSliderElement ? parseFloat(gainSliderElement.value) : 1.0;
      const gainSuffix = currentGainValue !== 1.0 ? `-gain${currentGainValue}x` : '';
      a.download = `edited-audio${gainSuffix}.wav`;
      document.body.appendChild(a);
      a.click();

      // Cleanup
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 100);
    });
  }
});
