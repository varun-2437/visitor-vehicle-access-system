ANDROID
Copy android/res into android/app/src/main/res and replace existing files.

WEBSITE
Copy the files in web/ into frontend/public/, then add to index.html <head>
(replace any existing icon link):
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">

IOS: drag ios/ sizes into the AppIcon set in Xcode.
PLAY STORE: store/play_store_512.png
ANYTHING ELSE: general/
