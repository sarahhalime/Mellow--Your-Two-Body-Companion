# blink_test.py -- your VERY FIRST Pico program. Run this before anything else.
#
# WHAT SUCCESS LOOKS LIKE: the LED module clipped into Grove port D16 blinks
# on and off every half-second, forever, until you press Stop in Thonny.
# If it blinks, your ENTIRE body stack is proven: USB cable carries data,
# MicroPython is flashed, the shield is seated, the module + cable work.
#
# HOW TO RUN: open this file in Thonny (with the Pico connected and
# MicroPython installed -- see README.md), click the green Run button.
#
# TWO VERSIONS BELOW -- our kit has the WS2813 RGB module, so that version is
# active. If your LED module is a plain single-color one, comment out the
# RGB block and un-comment the simple block.

# ---- VERSION 1: WS2813 RGB LED module on D16 (our kit -- ACTIVE) ----------
import neopixel, time
from machine import Pin

np = neopixel.NeoPixel(Pin(16), 1)   # D16 port -> GPIO 16, 1 pixel
while True:
    np[0] = (255, 40, 0); np.write(); time.sleep(0.5)   # warm orange ON
    np[0] = (0, 0, 0);    np.write(); time.sleep(0.5)   # OFF

# ---- VERSION 2: plain single-color LED module on D16 (comment V1 first) ---
# from machine import Pin
# import time
# led = Pin(16, Pin.OUT)   # D16 port -> GPIO 16
# while True:
#     led.toggle()
#     time.sleep(0.5)

# BONUS once the LED blinks: clip the buzzer into D18 and beep it --
# from machine import Pin, PWM
# import time
# buzz = PWM(Pin(18)); buzz.freq(880); buzz.duty_u16(20000)
# time.sleep(0.3); buzz.duty_u16(0)   # duty 0 = silent
