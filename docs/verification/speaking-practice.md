# Mira Speaking practice

Open **Learning → 英语陪练**. The three modes exercise the same answer and
recording flow with different plans:

- **每日雅思口语:** realistic cue card, 60 seconds to jot keywords, up to 120 seconds
  to speak uninterrupted, targeted feedback, then the **same** card for a second
  take. Three discussion questions follow, shown one at a time, anchored in the
  latest answer. Answer with a position, a reason and an actual example.
- **每周整场模拟:** three familiar Part 1 questions, one timed Part 2, then three
  Part 3 questions. No model critique or repeat interrupts the simulation.
  The end-of-session critique can consider all seven text answers. This is a
  training simulation, not an official administrator or band estimate.
- **英文面试:** use personal experience and optionally a Chinese outline to
  prepare; speak in English. The card and follow-ups use STAR and look for your
  actual actions and evidence. No model-generated life stories or scripts.

## Voice and network boundaries

The no-recording timer works without an API or microphone. Recording is optional
and uses the existing Expo audio stack. If a take is recorded, it can be played
locally. **发送录音到已配置的服务转写** sends just that take to the compatible speech
service set in **学习设置**. The app does not assume the selected chat service
also supports transcription. The user can correct the result or type the answer.

Feedback and model follow-ups are separate, explicit text sends to the provider
already configured in Agent settings. Second-take evaluation compares the two
takes; full mock review sends its answers. Preparation keywords and the Chinese
story outline are never sent. If a response is malformed, ungrounded or
unavailable, review continues via clearly labeled local self-checks and
context-anchored questions. The app never treats those as assessed feedback.
Text-only feedback is not an assessment of speech sounds, pauses, or delivery
speed and does not produce a band. Optional device text-to-speech requests an
installed `en-GB` voice if available; it identifies an installed English fallback
or leaves the text onscreen. No Gemini model or accent is assumed.

Deadlines are absolute and the native recorder has its own max duration. Leaving
the foreground stops an active answer and recording; prep time is wall-clock
time. Exiting or restarting discards in-memory answers, invalidates pending
responses and deletes temporary takes under normal lifecycle events. Temporary
audio is in the app cache, not copied into notes, lesson state, or the notebook;
an abrupt OS kill can leave a cache file. Network requests already received by a
configured service are not recalled when the screen aborts.

## Preserving old Learning data

**旧版场景陪练** is a secondary entry with the original saved-draft and
save-before-return behavior. Return to the new speaking home from that secondary
entry via **雅思与面试练习** or Android Back. The shared learning tabs remain in
place in both modes. Their leave guard asks before discarding an unfinished
answer or outline and does not interrupt active audio or processing. No old lesson, vocabulary, audio, or learning data
is migrated or deleted. The new notebook stores only the observation and next
action explicitly entered or confirmed by the user, with the topic/category/date.
It is local, has per-item deletion, and uses a separate SQLite database; adding
or removing an entry never writes the existing Learning snapshot.

## Checks

- Vitest exercises the full speaking reducer, exact bounded clocks, daily and
  mock order/limits, grounded feedback, one-question validation and voice
  selection. A React-rendered test starts each path through its actual controls;
  it also checks background stop, opt-in transcription and a late response
  ignored after exit.
- Device verification to run: open Learning → English practice, count through
  the mock, test microphone permission denial and permission-return, time expiry
  and background while recording, recover from an unsupported speech endpoint,
  switch between English voice availability cases, save and delete a mistake,
  relaunch, then resume an existing legacy draft. Confirm the expected old
  vocabulary/courses stay present.
