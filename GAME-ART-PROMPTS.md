# ChatLoop game art prompts

Use the existing Dice Up banner as a style reference if you like its look. Ask for
clean, playful game illustration with crisp shapes, confident outlines, bold
colour blocks, dimensional shading and a readable silhouette. Avoid realism,
watercolour, grain, rough brushwork, text, logos and watermarks.

Generate each image separately. Save the result somewhere convenient such as
Downloads. The artwork below is optional. The games retain their current art
until you install your own.

## Skyhop

### Banner — `skyhop cover`

> Create a 16:9 landscape game banner for Skyhop, a cheerful arcade flight game.
> A big, expressive blue swallow with a forked tail swoops diagonally across the
> centre toward a glowing golden collectible. Below it is a lively toy-like canal
> town with coral brick chimneys, deep blue roofs and bright turquoise water.
> Use bold graphic shapes, clean dark-blue outlines, crisp cel shading, a warm
> sunny horizon and energetic curved motion trails. Make the bird the clear
> focal point, with a strong silhouette that reads at small thumbnail size.
> Leave some breathing room near the edges. No words, letters, UI, logos, grain,
> photorealism or painted texture.

### Scrolling backdrop — `skyhop backdrop`

> Create a wide 2:1 side-scrolling background for a stylized arcade game. Show a
> bright teal-to-peach sky, layered distant hills, a charming canal town with
> varied stepped gables and windows, and a narrow waterline near the bottom.
> Keep the central flight area mostly clear and light enough to read a dark bird.
> Use crisp clean outlines, flat colour shapes and simple cel-shaded depth.
> Make the left and right edges meet seamlessly at the same heights for looping.
> No foreground chimneys, flying characters, collectibles, text, UI, grain or
> realistic rendering.


### Chimney body — `skyhop chimney`

> Create a straight-on vertical section of a cartoon brick chimney for a
> side-scrolling arcade game. 3:4 aspect ratio. Coral-red bricks with deep warm
> mortar, a slightly shaded right edge and a few simple highlights. The body
> fills the canvas from left to right, and the top and bottom edges repeat
> seamlessly when stacked. Clean bold outlines and crisp flat cel shading.
> No chimney cap, perspective tilt, scenery, text or grain.

### Chimney cap — `skyhop cap`

> Create only the wide horizontal top lip of a cartoon brick chimney, isolated on
> transparent background. Approximately 4:1 width-to-height, tightly cropped.
> A chunky coral and golden-orange rim with dark blue outline, bevelled corners
> and a clear flat underside. Match a clean cel-shaded arcade game. No body,
> scenery, shadow outside the object, text or grain.

### Collectible — `skyhop seed`

> Create a single small golden star-shaped seed collectible, centred and tightly
> cropped on transparent background, square. Use a chunky orange edge, warm
> yellow face, a small bright highlight and a simple dark outline. It must read
> at 28 pixels. No particles outside the shape, text, frame or grain.

## Landlord

### Banner — `landlord cover`

> Create a 16:9 landscape banner for Landlord, a playful Dou Dizhu card game.
> Show three oversized playing cards fanned diagonally over a rich jade-green
> tabletop. The centre card features an original, cheerful royal court figure
> with a stylized gold headdress and vermilion robe. The other cards show a
> geometric jade-and-gold back pattern. Add a few elegant curved cloud motifs,
> warm gold edge highlights and bold graphic shadows. Clean dark outlines,
> crisp vector-like shapes, rich emerald, coral, cream and gold. Make it vivid
> and easy to read as a thumbnail. No words, logos, watermarks, realistic
> faces, brush texture or grain. Keep any tiny rank marks simple.

### Court portraits — `landlord jack`, `landlord queen`, `landlord king`

> Create a square portrait for the centre of a stylized playing card. Draw an
> original royal court figure from the shoulders up in a playful graphic style
> inspired by traditional Chinese decorative shapes. Use a distinctive
> **[JACK / QUEEN / KING]** headdress, a jade or vermilion robe, warm gold
> detailing and a cream background. Strong dark outlines, simplified expressive
> face, crisp cel shading, bold readable shapes. Centre the face with room around
> it so it can be cropped. One upright portrait only. No letters, numbers,
> playing-card border, text, realism or grain.

Generate three separate portraits, replacing the bracketed words each time.
The game mirrors each portrait automatically for the lower half of the card.

### Card back — `landlord back`

> Create a vertical 5:7 playing-card back, viewed straight on. Fill the entire
> rectangular image with a symmetrical jade-green and gold geometric cloud
> pattern, a simple central diamond medallion and a thin double border. Rich
> emerald, warm gold and small vermilion accents. Crisp bold shapes, playful
> clean illustration, no shadows outside the card. No letters, numbers, text,
> logos, realism, brush texture or grain.

## Dice Up

Keep the existing banner. Optional centre-board artwork can use this prompt
with `diceup board`.

> Create a square decorative world-tour board-game centre surface. A deep
> blue-green enamel field with subtle curved map lines, tiny compass marks,
> restrained coral and gold accents, and a thin decorative border. Keep the
> middle clear and low contrast so real dice, buttons and chat remain readable
> on top. Crisp flat shapes, dimensional edge details, playful premium arcade
> style. No text, numbers, dice, game controls, logos, grain or realism.

## Install an image on Windows

1. Open PowerShell in the ChatLoop repository folder.
2. If Pillow is missing, run `py -m pip install Pillow` once.
3. Run the command for the image you made, replacing the path with your file.
   For example

   ```powershell
   py tools/install-game-art.py skyhop cover "$HOME\Downloads\skyhop-banner.png"
   py tools/install-game-art.py skyhop swallow "$HOME\Downloads\swallow.png"
   py tools/install-game-art.py landlord king "$HOME\Downloads\king.png"
   ```

   Use the game and slot shown in each heading. Install both `skyhop chimney`
   and `skyhop cap` to replace the in-game chimneys together.
4. Test the game locally. The helper saves WebP files and updates the game’s
   art configuration. For banners it keeps a copy named `cover.previous.webp`.
5. Commit the changed image and configuration files to your website repository
   when you are ready to publish.

Crop transparent sprites closely to the object before installing. Keep the
chimney body and cap in the requested aspect ratios to avoid empty padding.
