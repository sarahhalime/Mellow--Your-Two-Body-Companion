# main.py -- MELLOW's body. Runs on the Raspberry Pi Pico (MicroPython).
#
# WHAT THIS DOES
#   The Pico listens on its USB cable for one command per line and "performs"
#   that state with the LED + buzzer (+ optional servo). Commands come from the
#   backend on the demo laptop, or from YOU typing in Thonny's shell.
#
# COMMANDS (docs/CONTRACTS.md, Contract 2 -- one per line, Enter at the end):
#   M      meditate  : slow warm amber glow (breathing, ~6 s per cycle)
#   P      peek      : dim white
#   S      stare     : sharp full white + low 120 Hz hum pulse every 2 s
#   R      rampage   : red strobe + 880 Hz chirps
#   B      breathe   : blue fade, 4 s up / 4 s down
#   H<bpm> heartbeat : e.g. "H72" -> LED pulses like a heart at 72 beats/min
#   Anything else is silently IGNORED. The body never crashes on bad input.
#
# WIRING (Grove shield on the Pico):
#   D16 port -> WS2813 RGB LED module   (GPIO 16)
#   D18 port -> buzzer module           (GPIO 18)
#   optional servo: brown->GND, red->VBUS(5V), orange->GPIO 17
#
# HOW TO TEST WITH NOTHING ELSE RUNNING
#   Run this file in Thonny, click into the shell, type  R  and press Enter.
#   The LED strobes red. Type  H72  -> heartbeat. Type  M  -> calm again.
#
# DESIGN NOTE (why the code looks the way it does):
#   Every animation is computed from the clock (time.ticks_ms) instead of
#   long sleep loops. The main loop spins every ~20 ms, so a new command
#   interrupts any animation within ~50 ms. Never add a long time.sleep()
#   inside a state -- that would make the body ignore commands.

# ---------------------------------------------------------------- settings --

# Set to True if your LED module is a plain single-color LED (just on/off)
# instead of the WS2813 RGB module. In simple mode every color is squashed
# to on/off: "bright enough" = on, dim/off = off. You still see meditate as
# a slow blink, rampage as a fast blink, heartbeat as one flash per beat.
SIMPLE_LED = False

# Set to True ONLY if a servo is wired to GPIO 17. When False, no servo
# code runs at all (no PWM is even created on that pin).
SERVO_ENABLED = False

LED_PIN = 16     # Grove port D16
BUZZER_PIN = 18  # Grove port D18
SERVO_PIN = 17   # jumper wires, see README

# ------------------------------------------------------------------- setup --

import sys
import select
import time
from machine import Pin, PWM

if SIMPLE_LED:
    _led = Pin(LED_PIN, Pin.OUT)

    def set_led(r, g, b):
        # Simple LED can only be on or off. Treat "reasonably bright" as on.
        _led.value(1 if (r + g + b) > 90 else 0)
else:
    import neopixel
    _np = neopixel.NeoPixel(Pin(LED_PIN), 1)  # 1 pixel on the module

    def set_led(r, g, b):
        _np[0] = (r, g, b)
        _np.write()

_buzz = PWM(Pin(BUZZER_PIN))
_buzz.duty_u16(0)  # duty 0 = silent (IMPORTANT: always return here)

def buzzer(freq_hz):
    """Turn the buzzer on at freq_hz, or off if freq_hz is 0."""
    if freq_hz > 0:
        _buzz.freq(freq_hz)
        _buzz.duty_u16(20000)  # ~30% duty -- loud enough, not ear-splitting
    else:
        _buzz.duty_u16(0)

if SERVO_ENABLED:
    _servo = PWM(Pin(SERVO_PIN))
    _servo.freq(50)  # standard servo signal: 50 Hz

    def servo_angle(deg):
        """Point the servo at deg (0..180). 0 = resting, 90 = facing you."""
        deg = max(0, min(180, deg))
        # 50 Hz PWM: ~0.5 ms pulse = 0 deg, ~2.5 ms = 180 deg.
        _servo.duty_u16(int(1638 + (deg / 180) * 6553))

# ------------------------------------------------------------ state machine --

state = "M"                     # current command letter
state_start = time.ticks_ms()   # when we entered this state
bpm = 70                        # heartbeat speed for state H
last_beat = state_start         # when the last heartbeat "thump" started

def enter_state(new_state, now):
    """Switch state and reset everything that must not leak between states."""
    global state, state_start, last_beat
    state = new_state
    state_start = now
    last_beat = now
    buzzer(0)  # whatever the old state was doing, go quiet first
    if SERVO_ENABLED and new_state == "M":
        servo_angle(0)  # meditate: head returns to rest

def handle_command(cmd):
    """Parse one line from serial. Bad input is ignored -- never crash."""
    global bpm
    cmd = cmd.strip().upper()  # accept lowercase so shell-typing is forgiving
    if not cmd:
        return
    now = time.ticks_ms()
    if cmd[0] == "H":
        # H72 -> heartbeat at 72 bpm. Reject anything non-numeric.
        try:
            new_bpm = int(cmd[1:])
        except ValueError:
            return  # e.g. "Hxyz" -> ignored
        if 20 <= new_bpm <= 220:  # sane human range; garbage stays out
            bpm = new_bpm
            if state != "H":
                enter_state("H", now)
            # if already in H, keep the beat phase -- just change the speed
    elif cmd in ("M", "P", "S", "R", "B"):
        enter_state(cmd, now)
    # anything else: ignored on purpose (Contract 2)

# --------------------------------------------------- one frame of animation --

def render(now):
    """Draw the current state for this instant. Called every ~20 ms."""
    elapsed = time.ticks_diff(now, state_start)

    if state == "M":
        # Meditate: warm amber "breathing", ~6 s per full in-out cycle.
        phase = elapsed % 6000
        # triangle wave 0..1..0 across the 6 s
        v = phase / 3000 if phase < 3000 else (6000 - phase) / 3000
        bright = 15 + int(v * 140)          # never fully dark -- it's alive
        set_led(bright, int(bright * 0.35), 0)  # amber = red + a little green
        buzzer(0)

    elif state == "P":
        # Peek: dim white, silent. "I noticed something."
        set_led(40, 40, 40)
        buzzer(0)

    elif state == "S":
        # Stare: sharp full white + a low 120 Hz hum pulse every 2 s.
        set_led(255, 255, 255)
        buzzer(120 if (elapsed % 2000) < 150 else 0)
        if SERVO_ENABLED:
            # Sweep slowly 0 -> 90 degrees (slow = menacing), then hold.
            servo_angle(min(90, elapsed // 40))  # 90 deg in ~3.6 s

    elif state == "R":
        # Rampage: red strobe + 880 Hz chirps.
        on = (elapsed % 160) < 80           # strobe ~6x per second
        set_led(255 if on else 0, 0, 0)
        buzzer(880 if (elapsed % 300) < 45 else 0)

    elif state == "B":
        # Breathe: blue fade, 4 s up then 4 s down (guides the user's breath).
        phase = elapsed % 8000
        v = phase / 4000 if phase < 4000 else (8000 - phase) / 4000
        set_led(0, int(v * 60), int(v * 255))
        buzzer(0)

    elif state == "H":
        # Heartbeat: one "thump" every 60000/bpm ms.
        global last_beat
        interval = 60000 // bpm
        if time.ticks_diff(now, last_beat) >= interval:
            last_beat = now
        p = time.ticks_diff(now, last_beat)  # ms since this beat started
        if p < 90:
            set_led(255, 0, 30)   # sharp bright attack
        elif p < 200:
            set_led(60, 0, 8)     # dim decay (~110 ms)
        else:
            set_led(8, 0, 1)      # near-off until the next beat
        buzzer(0)

# ------------------------------------------------------- startup self-test --

def self_test():
    """1 s rainbow sweep + one short beep. If you see/hear this, the body
    stack works: power, MicroPython, LED wiring, buzzer wiring -- all good.
    (With SIMPLE_LED the 'rainbow' is just the LED on solid for 1 s.)"""
    start = time.ticks_ms()
    while time.ticks_diff(time.ticks_ms(), start) < 1000:
        hue = (time.ticks_diff(time.ticks_ms(), start) * 255) // 1000
        # cheap hue wheel: walk red -> green -> blue
        if hue < 85:
            set_led(255 - hue * 3, hue * 3, 0)
        elif hue < 170:
            h = hue - 85
            set_led(0, 255 - h * 3, h * 3)
        else:
            h = hue - 170
            set_led(h * 3, 0, 255 - h * 3)
        time.sleep_ms(20)
    buzzer(880)
    time.sleep_ms(120)
    buzzer(0)
    set_led(0, 0, 0)

# --------------------------------------------------------------- main loop --

self_test()
enter_state("M", time.ticks_ms())  # default performance: calm meditate

# Non-blocking serial read: poll tells us "there is at least one character
# waiting" without ever stopping the animation to wait for one.
_poll = select.poll()
_poll.register(sys.stdin, select.POLLIN)
_line = ""  # characters received so far, until we see a newline

while True:
    # 1) Drain any waiting characters (never blocks).
    #    We build the line ourselves char-by-char because sys.stdin.readline()
    #    would freeze the animation until a newline arrives.
    try:
        while _poll.poll(0):
            ch = sys.stdin.read(1)
            if ch in ("\n", "\r"):
                if _line:
                    handle_command(_line)
                _line = ""
            else:
                _line += ch
                if len(_line) > 16:
                    _line = ""  # line noise / garbage guard -- just discard
    except Exception:
        # A weird byte on the wire must never kill the body (Contract 2:
        # unknown input is ignored). Drop it and keep performing.
        _line = ""

    # 2) Draw one frame of whatever state we are in.
    render(time.ticks_ms())

    # 3) Short nap. 20 ms per frame = new commands take effect within ~50 ms.
    time.sleep_ms(20)
