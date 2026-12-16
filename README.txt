ALEX APPARELS — HOURLY PRODUCTION REPORT
========================================

WHAT THIS IS
A small offline web app (PWA) for recording hourly garment production and
sending the result out as Excel, PDF or CSV, or on paper.

It keeps everything on the phone or computer it is used on. No account,
no internet needed after the first load.


FILES
  index.html, style.css, app.js     the app
  xlsx.js                           Excel (.xlsx) writer
  pdf.js                            PDF writer
  vendor/pdf-lib.min.js             PDF engine (loaded only when exporting)
  vendor/fontkit.umd.min.js         font shaping for PDF (Arabic + Latin)
  fonts/plex-ar-*.ttf               IBM Plex Sans Arabic, used inside the PDF
  manifest.webmanifest, sw.js       install + offline support
  icon.svg, icons/*.png             app icons

Everything the app needs is in this folder. Nothing is loaded from the
internet, so it keeps working in airplane mode.


HOW TO PUBLISH
1. Extract the ZIP.
2. Upload the CONTENTS of this folder to a static host
   (Netlify Drop: https://app.netlify.com/drop, or your own hosting).
3. Open the HTTPS address on the phone.
4. Android / Chrome: menu > Install app (or Add to Home screen).
   iPhone / Safari: Share > Add to Home Screen.

Do not open index.html straight from the file manager if you want the
installed app and offline mode. Publish it on HTTPS first.


HOW TO USE IT
- Hall, Department and Name: tap "Edit" on the report strip.
- Each numbered operation has a stage, operator and target per hour.
- Choose Enter by hour, then use Save & next to work through the operations.
- Tap any hour square to enter or edit one output number.
- Pick a break for each report. Previously entered hours outside the chosen
  schedule are marked with an asterisk and still count towards actual output.
- The summary at the top updates as you type; achievement stays honest
  when no target is set.
- Everything saves by itself. The dot on the report strip shows the state.
- Deleting an operation or a report can be undone for a few seconds.
- Choose a date and style on the report strip, then tap Open Style.
  A different date opens a separate report in the same hall.
- The report picker (top right) switches between saved reports,
  starts a new one, or duplicates the current one to another date or hall.


EXPORTS
  Excel workbook   .xlsx, laid out like the report: header block, hourly
                   columns with one number per hour, a totals row,
                   plus a summary sheet.
  PDF document     A4 landscape vector PDF, same layout, prints cleanly.
  CSV              plain text for any spreadsheet.
  Print            the browser's print dialog with a print stylesheet.

The PDF and Excel files are generated on the device. No upload.


GOOD TO KNOW
- Reports live in this browser's local storage under the key alexReport_v2,
  one report per date + hall + style. Reports saved by the previous version of this
  file retain their entries and totals.
- Clearing site data, or "clear browser data", deletes them. Export a backup
  (Excel or CSV) from time to time.
- Reports do not sync between devices.


FONTS AND LICENSES
IBM Plex Sans Arabic (SIL Open Font License 1.1) is bundled for PDF export
only, see fonts/LICENSE.txt. pdf-lib and fontkit are MIT licensed.
