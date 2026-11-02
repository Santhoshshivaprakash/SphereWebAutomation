/**
 * CENTRAL SELECTOR REGISTRY (Sphere)  —  the ONE place to change when the portal
 * DOM changes. Specs & helpers import `sel` from here instead of hard-coding CSS,
 * so a renamed class / restructured element is a one-line edit here.
 *
 * TEXT / wording (button & heading labels, English + Hindi) is handled by
 * `helpers/i18n.ts` (`hiAlso(...)`). Keep WORDING there and STRUCTURE (css) here.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ROBUSTNESS LADDER — prefer the TOP; it survives restyles & restructures:
 *   1. data-testid        getByTestId('otp-field')      ← MOST stable (ask the FE to add).
 *   2. role + name         getByRole('button',{name})    ← semantic; name via i18n.ts.
 *   3. visible text        getByText(hiAlso(/next/i))    ← bilingual.
 *   4. attribute-contains  [class*="snackbar"]           ← tolerant of class-suffix churn.
 *   5. exact class / id     input#firstname, button.done-btn ← breaks when renamed.
 *   6. xpath / deep css     (//input[@id='code'])[1]     ← AVOID: most fragile. Flagged ⚠ below.
 *
 * Comma-separated values are FALLBACK CHAINS: the first shape that exists wins.
 *
 * ⚠ The entries marked "xpath/id — fragile" are the ones most likely to break
 * on a UI change. Centralising them here means a break is a one-line fix. The
 * durable fix is for the frontend to add `data-testid` attributes to these
 * elements — then they move to rung 1 and stop breaking. See SELECTORS-GUIDE.
 * ──────────────────────────────────────────────────────────────────────────
 */
export const sel = {
  // ════════ Create Account — full signup wizard + onboarding ════════
  // Most of the wizard is driven by TEXT/role (hiAlso) and stays robust; these
  // are the STRUCTURAL bits (ids/classes/xpath) that actually change.
  createAccount: {
    // ── Entry: the "Create an account" radio (Material ids shift per build) ──
    createAccountRadioA: '(//input[@id="mat-radio-2-input"])[1]', // xpath — fragile
    createAccountRadioB: '(//input[@id="mat-radio-3-input"])[1]', // xpath — fragile
    // Generic radio shapes used by the element-coverage spec:
    radioButton: 'mat-radio-button',
    radioNative: 'input[type="radio"]',
    mdcRadio: '.mdc-radio',

    // ── Language screen ──
    englishRadio: 'input#mat-radio-2-input', // id — fragile

    // ── Registration form ──
    firstName: 'input#firstname',            // id — fragile
    lastName: 'input#lastname',              // id — fragile
    email: 'input#email-field',              // id — fragile
    byPasswordRadio: 'input#mat-radio-6-input', // id — fragile
    // Any free-text field (name/email) — used by the coverage spec:
    textField: 'input:not([type="radio"]):not([type="hidden"]):not([type="password"])',

    // ── Password ──
    password: 'input#password-field',        // id — fragile
    confirmPassword: 'input#confpassword-field', // id — fragile

    // ── OTP ── (one #code field, or one box per digit)
    otpField: 'input#code',                  // id — fragile
    otpFieldXpath: "(//input[@id='code'])[1]", // xpath — fragile (same field, xpath form)
    otpDigitBox: 'input[maxlength="1"]',

    // ── Terms & Conditions ──
    tncCheckbox: 'input#mat-mdc-checkbox-1-input', // id — fragile
    acceptTnc: 'button.accept-btn',          // class — fragile
    declineTnc: 'button.decline-btn',        // class — fragile

    // ── Onboarding / "Tell us about you" profile ──
    menuIcon: "img[alt='menu']",             // hamburger on narrow layouts
    dobYear: 'select#year',                  // id — fragile
    dobMonth: 'select#month',                // id — fragile
    dobDate: 'select#date',                  // id — fragile
    country: 'select#country',               // id — fragile
    nextBtn: 'button#next-btn',              // id — fragile
    backgroundFirstCard: "//div[@class='content']//div[1]//div[1]", // xpath — VERY fragile (positional)
    profession: 'select#profession',         // id — fragile
    rnRmNumber: "input[placeholder='RN/RM Number']",
    orgType: 'select#orgType',               // id — fragile
    orgName: "input[placeholder='Organization Name']",
    doneBtn: 'button#done-btn',              // id — fragile

    // ── Misc on the signup screens ──
    logo: 'img[alt*="logo" i], img[alt*="aastrika" i]',
    toast: 'mat-snack-bar-container, [role="alert"], [class*="snackbar"], [class*="toast"]',
    cookieConsent: 'button:has-text("Accept"), .fc-cta-consent, #cookieConsent button',
  },

  // ════════ Yopmail inbox — only to READ the signup OTP email ════════
  yopmail: {
    loginInput: 'input#login',   // "enter an inbox name" box
    refresh: '#refresh',          // reload the inbox
    message: 'button.lm, div.m',  // a message row in the inbox list
    inboxFrame: '#ifinbox',       // the inbox iframe
    mailFrame: '#ifmail',         // the opened-mail iframe
  },
} as const;

export type Selectors = typeof sel;
