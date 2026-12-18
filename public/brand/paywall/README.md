# Paywall art

This is art for the in-app paywalls: locked agents, the upgrade dialog and plan limits. It matches the Selestial lavender ad creatives, with soft aura gradients and clean 3D home-service objects. All of it is original. Each object was modelled and rendered for Selestial, so there is no third-party licence and no brand on any of it.

## Objects

The objects are transparent WebP, cropped tight, about 1200px on the long side:

- `spray-bottle.webp`
- `bucket-and-sponge.webp`
- `squeegee.webp`
- `house-key.webp`
- `broom.webp`
- `house.webp`

## Gradients

The gradients are 1600×1000 WebP, already blurred, with the film grain baked in:

| File | Use |
|---|---|
| `aura-lavender.webp` | Light panel (the ads' `p1`) |
| `aura-lavender-right.webp` | Light panel, darker on the right (`p2`) |
| `aura-lavender-deep.webp` | Light-to-deep panel (`p3`) |
| `aura-dark.webp` | Dark card (`dark`) |

If you'd rather draw a gradient in CSS so it scales, put it on an element with `inset:-10%; filter:blur(34px)` inside an `overflow:hidden` parent:

```css
/* aura-lavender */
background: radial-gradient(45% 70% at 8% 20%,#5B2FE0 0%,rgba(91,47,224,.7) 35%,transparent 75%),radial-gradient(45% 60% at 92% 15%,#EFE9FF 0%,rgba(230,221,255,.85) 40%,transparent 80%),radial-gradient(60% 60% at 45% 95%,#241668 0%,rgba(36,22,104,.6) 50%,transparent 85%),linear-gradient(135deg,#8C66FF,#C9B6FF 55%,#E6DDFF);
/* aura-lavender-right */
background: radial-gradient(40% 70% at 95% 40%,#4F25D6 0%,rgba(79,37,214,.65) 40%,transparent 80%),radial-gradient(50% 70% at 10% 10%,#F1ECFF 0%,rgba(222,212,255,.85) 40%,transparent 80%),radial-gradient(50% 50% at 30% 100%,#7B57FA 0%,transparent 80%),linear-gradient(160deg,#D9CEFF,#9C7DFF 60%,#3A26B0);
/* aura-lavender-deep */
background: radial-gradient(50% 80% at 50% 105%,#1D1250 0%,rgba(29,18,80,.75) 45%,transparent 85%),radial-gradient(35% 60% at 5% 10%,#E6DDFF 0%,transparent 75%),radial-gradient(35% 60% at 100% 0%,#B9A2FF 0%,transparent 75%),linear-gradient(180deg,#A68BFF,#6A43F0 60%,#2A1C78);
/* aura-dark */
background: radial-gradient(38% 55% at 56% 32%,rgba(76,52,214,.95) 0%,rgba(52,34,160,.6) 45%,transparent 78%),radial-gradient(22% 60% at 104% 22%,#D6C9FF 0%,rgba(168,140,255,.75) 40%,transparent 85%),radial-gradient(30% 40% at 100% 100%,rgba(110,72,240,.55) 0%,transparent 80%),linear-gradient(90deg,#06051A 0%,#0C0A2A 45%,#120E3A 100%);
```

## Colours used in the ads

| Use | Value |
|---|---|
| Page (light) | `#FCFBFF` → `#F7F5FC` |
| Headline text | `#100D1C` |
| Headline second line (gradient) | `linear-gradient(95deg,#9C7DFF 0%,#6A43F0 45%,#3E2A9E 100%)` |
| Body text | `#5E5872` |
| Object palette: white | `#F6F3FF` |
| Object palette: lavender | `#C9B8FF` |
| Object palette: violet | `#7B57FA` |
| Object palette: deep | `#3A26B0` |
