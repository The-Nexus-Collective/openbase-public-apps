package one.openbase.openteams

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import uniffi.openteams_engine.JoinChoice
import uniffi.openteams_engine.MeetingPhase
import uniffi.openteams_engine.MeetingView

enum class CallLayout { GALLERY, SPEAKER }

enum class CallPanel { CHAT, PEOPLE }

/**
 * The call the person is in or going into, a huddle or a meeting: the screen over the app, the
 * bar above it while they read elsewhere, and the phone's camera and sound following the engine.
 * The engine runs the call itself (LiveKit's WebRTC); sharing the screen is left out on the phone.
 */
class CallModel(private val app: AppModel, private val context: Context) {
    val engine get() = app.engine
    val camera = Camera(context)
    private val settings = context.getSharedPreferences("openteams", Context.MODE_PRIVATE)
    private val audio = context.getSystemService(AudioManager::class.java)

    var view by mutableStateOf<MeetingView?>(null); private set
    /** The call fills the screen; otherwise a bar above the app shows it. */
    var open by mutableStateOf(false)
    var panel by mutableStateOf<CallPanel?>(null)
    var layout by mutableStateOf(runCatching { CallLayout.valueOf(settings.getString("meetingLayout", null)!!) }.getOrDefault(CallLayout.GALLERY))
        private set
    var front by mutableStateOf(settings.getBoolean("meetingFrontCamera", true)); private set
    /** What the person chose before going in. */
    var microphone by mutableStateOf(true)
    var cameraOn by mutableStateOf(settings.getBoolean("meetingCamera", false))
    /** The camera could not start (no permission or none there). */
    var cameraProblem by mutableStateOf(false); private set
    /** The own tile shows the camera. */
    var cameraLive by mutableStateOf(false); private set
    /** The sound comes from the loudspeaker (or a headset), not the earpiece. */
    var loudspeaker by mutableStateOf(true); private set

    private var inviting = false
    private var cameraWanted = false
    private var cameraSerial = 0
    private var audioOn = false
    private var focus: AudioFocusRequest? = null
    /** The person went in without allowing the microphone: it is turned off once in. */
    private var silenceOnJoin = false
    /** What the call's notice says now, so it changes only when that does. */
    private var shownNotice: String? = null

    val isIn: Boolean get() = view?.let { it.phase == MeetingPhase.LIVE || it.phase == MeetingPhase.RECONNECTING } ?: false

    fun choose(next: CallLayout) {
        layout = next
        settings.edit().putString("meetingLayout", next.name).apply()
    }

    fun switchCamera() {
        front = !front
        settings.edit().putBoolean("meetingFrontCamera", front).apply()
        if (cameraWanted) {
            cameraWanted = false
            view?.let { follow(it) }
        }
    }

    /** The camera chosen before going in, shown at once. */
    fun chooseCamera(on: Boolean) {
        cameraOn = on
        view?.let { follow(it) }
    }

    fun refresh(next: MeetingView?) {
        val was = view
        if (view != next) view = next
        audio(next)
        if (next != null && was != null && next.handsRaised > was.handsRaised) playHandSound()
        if (next == null) {
            open = false
            panel = null
            inviting = false
            silenceOnJoin = false
            setCamera(false, publish = false)
            return
        }
        if (was == null) {
            open = true
            loudspeaker = true
            app.catchingUp = false
            // A huddle is heard and not seen until the person turns the camera on; a meeting starts as the last one went in.
            cameraOn = !next.huddle && settings.getBoolean("meetingCamera", false)
        }
        if (inviting) {
            next.guestLink?.let { link ->
                inviting = false
                copy(link)
                app.say(context.getString(R.string.guest_link_copied_waits))
            }
        }
        if (silenceOnJoin && isIn) {
            silenceOnJoin = false
            if (next.microphone) engine.meetingMicrophone(false)
        }
        if (audioOn) {
            val notice = next.title + "\n" + CallService.state(context, next)
            if (notice != shownNotice) {
                shownNotice = notice
                CallService.show(context, next)
            }
        }
        follow(next)
    }

    /**
     * Runs what starts a huddle once the microphone is allowed (asked here first): the engine
     * goes in with the microphone on. Without it the huddle runs muted.
     */
    fun huddle(start: () -> Unit) {
        ask(callPermissions()) { allowed ->
            if (!allowed) {
                silenceOnJoin = true
                app.say(context.getString(R.string.microphone_not_allowed))
            }
            start()
        }
    }

    fun join() {
        ask(callPermissions()) { allowed ->
            if (microphone && !allowed) app.say(context.getString(R.string.microphone_not_allowed))
            if (view?.huddle != true) settings.edit().putBoolean("meetingCamera", cameraOn).apply()
            engine.joinMeeting(JoinChoice(microphone && allowed, cameraOn && !cameraProblem, null, null))
        }
    }

    fun invite() {
        val link = view?.guestLink
        if (link != null) {
            copy(link)
            app.say(context.getString(R.string.guest_link_copied))
        } else {
            inviting = true
            engine.meetingInvite()
        }
    }

    /**
     * A huddle's chat is the thread of its line in the conversation, as in Slack: the call goes
     * to the bar above the app and the thread opens, and what is written stays in the
     * conversation after the call. A meeting's chat is its panel.
     */
    fun chat() {
        val view = view ?: return
        val channel = view.channel
        if (!view.huddle || channel == null) {
            panel = CallPanel.CHAT
            return
        }
        open = false
        engine.openHuddleThread()
        app.follow(channel)
    }

    fun toggleMicrophone() {
        val view = view ?: return
        if (!isIn) return
        if (!view.microphone && !allowed(Manifest.permission.RECORD_AUDIO)) {
            ask(callPermissions()) { if (it) engine.meetingMicrophone(true) else app.say(context.getString(R.string.microphone_not_allowed)) }
            return
        }
        engine.meetingMicrophone(!view.microphone)
    }

    fun toggleCamera() {
        val view = view ?: return
        if (isIn) engine.meetingCamera(!view.camera)
    }

    fun toggleHand() {
        val view = view ?: return
        if (isIn) engine.meetingHand(!view.hand)
    }

    fun toggleCaptions() {
        val view = view ?: return
        if (isIn) engine.meetingCaptions(!view.captions)
    }

    fun toggleLoudspeaker() {
        loudspeaker = !loudspeaker
        route()
    }

    fun leave() {
        engine.leaveMeeting()
    }

    fun copy(text: String) {
        context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(null, text))
    }

    // Following the engine

    /**
     * The phone's sound while a call runs: speech in and out, the loudspeaker or the earpiece,
     * and a foreground service that keeps the microphone while the screen is off or another app
     * is in front. Off again once it ended.
     */
    /** Someone else raised a hand: the sound every call client plays, as an in-call tone on the call's speaker. */
    private fun playHandSound() {
        val attributes = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        val player = MediaPlayer.create(context, R.raw.hand_raised, attributes, audio.generateAudioSessionId()) ?: return
        player.setOnCompletionListener { it.release() }
        player.start()
    }

    private fun audio(view: MeetingView?) {
        val wanted = view != null && view.phase != MeetingPhase.ENDED && view.phase != MeetingPhase.DECLINED && view.phase != MeetingPhase.PREJOIN
        if (wanted == audioOn) return
        audioOn = wanted
        if (wanted) {
            val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build(),
                )
                .build()
            focus = request
            audio.requestAudioFocus(request)
            audio.mode = AudioManager.MODE_IN_COMMUNICATION
            route()
            if (!app.demo) CallService.start(context)
        } else {
            shownNotice = null
            CallService.stop(context)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                audio.clearCommunicationDevice()
            } else {
                @Suppress("DEPRECATION")
                audio.isSpeakerphoneOn = false
            }
            audio.mode = AudioManager.MODE_NORMAL
            focus?.let { audio.abandonAudioFocusRequest(it) }
            focus = null
        }
    }

    /** The loudspeaker gives way to a headset the person put on, as the phone's own calls do. */
    private fun route() {
        if (!audioOn) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val devices = audio.availableCommunicationDevices
            val headset = devices.firstOrNull { it.type in HEADSETS }
            val device = when {
                headset != null -> headset
                loudspeaker -> devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                else -> devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            }
            if (device != null) audio.setCommunicationDevice(device) else audio.clearCommunicationDevice()
        } else {
            @Suppress("DEPRECATION")
            audio.isSpeakerphoneOn = loudspeaker && !audio.isWiredHeadsetOn && !audio.isBluetoothScoOn
        }
    }

    private fun follow(view: MeetingView) {
        val wanted = when (view.phase) {
            MeetingPhase.LIVE, MeetingPhase.RECONNECTING -> view.camera
            MeetingPhase.PREJOIN, MeetingPhase.JOINING, MeetingPhase.ASKING, MeetingPhase.WAITING, MeetingPhase.CONNECTING -> cameraOn
            MeetingPhase.DECLINED, MeetingPhase.ENDED -> false
        }
        setCamera(wanted, publish = isIn)
    }

    /** Runs the camera while wanted; the engine gets its frames while in the call. */
    private fun setCamera(on: Boolean, publish: Boolean) {
        val engine = engine
        camera.push = if (on && publish) { width, height, stride, bgra -> engine.meetingPushCamera(width.toUInt(), height.toUInt(), stride.toUInt(), bgra) } else null
        if (on == cameraWanted) return
        cameraWanted = on
        val serial = ++cameraSerial
        if (!on) {
            camera.stop()
            cameraLive = false
            return
        }
        ask(listOf(Manifest.permission.CAMERA)) { allowed ->
            if (serial != cameraSerial || !cameraWanted) return@ask
            if (!allowed) {
                cameraFailed()
                return@ask
            }
            camera.start(front) { started ->
                if (serial != cameraSerial || !cameraWanted) return@start
                if (started) {
                    cameraProblem = false
                    cameraLive = true
                } else {
                    cameraFailed()
                }
            }
        }
    }

    private fun cameraFailed() {
        cameraProblem = true
        cameraLive = false
        cameraWanted = false
        camera.stop()
        app.say(context.getString(R.string.camera_not_allowed))
        if (isIn) engine.meetingCamera(false) else cameraOn = false
    }

    // Permissions

    private fun callPermissions(): List<String> = buildList {
        add(Manifest.permission.RECORD_AUDIO)
        // The notice of the running call, from which it is reopened or left.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun allowed(permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    /**
     * Asks for what is not allowed yet; `done` hears whether the first of them is allowed now.
     * The sample workspace's calls hear nobody, so they go without the microphone.
     */
    private fun ask(permissions: List<String>, done: (Boolean) -> Unit) {
        if (app.demo && permissions.first() == Manifest.permission.RECORD_AUDIO) {
            done(true)
            return
        }
        val missing = permissions.filterNot(::allowed)
        val activity = app.host?.get() as? MainActivity
        if (missing.isEmpty() || activity == null) {
            done(allowed(permissions.first()))
            return
        }
        activity.ask(missing) { done(allowed(permissions.first())) }
    }

    private companion object {
        val HEADSETS = setOf(
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
        )
    }
}
