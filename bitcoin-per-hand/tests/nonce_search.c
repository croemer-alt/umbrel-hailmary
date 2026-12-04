/* Nur fuer den regtest-Test: sucht zu einem 80-Byte-Header eine Nonce, deren Hash
 * mindestens Schwierigkeit 1 hat (32 fuehrende Null-Bits). ckpool verlangt fuer einen
 * Block mindestens Schwierigkeit 1, auch wenn das regtest-Ziel viel leichter ist.
 * Die gefundene Nonce wird danach ganz normal ueber die Werkbank eingegeben.
 *
 * Nutzt die SHA-Befehle moderner CPUs (SHA-NI), sonst waeren 4 Milliarden Versuche zu langsam.
 * Vor der Suche prueft ein Selbsttest gegen OpenSSL, dass richtig gerechnet wird.
 *   gcc -O3 -msha -msse4.1 -pthread nonce_search.c -lcrypto -o nonce_search
 *   ./nonce_search <header_hex> <threads>   -> gibt die Nonce (dezimal) aus oder Exit 1 */
#include <immintrin.h>
#include <openssl/evp.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const uint32_t K[64] = {
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
static const uint32_t IV[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};

/* Eine SHA-256-Kompression (64 Byte) mit SHA-NI. */
static inline void compress(uint32_t st[8], const uint8_t *data) {
    const __m128i MASK = _mm_set_epi64x(0x0c0d0e0f08090a0bULL, 0x0405060700010203ULL);
    __m128i TMP = _mm_loadu_si128((const __m128i *)&st[0]);
    __m128i S1 = _mm_loadu_si128((const __m128i *)&st[4]);
    TMP = _mm_shuffle_epi32(TMP, 0xB1);
    S1 = _mm_shuffle_epi32(S1, 0x1B);
    __m128i S0 = _mm_alignr_epi8(TMP, S1, 8);
    S1 = _mm_blend_epi16(S1, TMP, 0xF0);
    const __m128i A0 = S0, C0 = S1;
    __m128i M[4], MSG;
#pragma GCC unroll 16
    for (int g = 0; g < 16; g++) {
        if (g < 4) M[g] = _mm_shuffle_epi8(_mm_loadu_si128((const __m128i *)(data + 16 * g)), MASK);
        MSG = _mm_add_epi32(M[g & 3], _mm_loadu_si128((const __m128i *)&K[4 * g]));
        S1 = _mm_sha256rnds2_epu32(S1, S0, MSG);
        if (g >= 3 && g <= 14) {
            TMP = _mm_alignr_epi8(M[g & 3], M[(g - 1) & 3], 4);
            M[(g + 1) & 3] = _mm_add_epi32(M[(g + 1) & 3], TMP);
            M[(g + 1) & 3] = _mm_sha256msg2_epu32(M[(g + 1) & 3], M[g & 3]);
        }
        MSG = _mm_shuffle_epi32(MSG, 0x0E);
        S0 = _mm_sha256rnds2_epu32(S0, S1, MSG);
        if (g >= 1 && g <= 12) M[(g - 1) & 3] = _mm_sha256msg1_epu32(M[(g - 1) & 3], M[g & 3]);
    }
    S0 = _mm_add_epi32(S0, A0);
    S1 = _mm_add_epi32(S1, C0);
    TMP = _mm_shuffle_epi32(S0, 0x1B);
    S1 = _mm_shuffle_epi32(S1, 0xB1);
    S0 = _mm_blend_epi16(TMP, S1, 0xF0);
    S1 = _mm_alignr_epi8(S1, TMP, 8);
    _mm_storeu_si128((__m128i *)&st[0], S0);
    _mm_storeu_si128((__m128i *)&st[4], S1);
}

static unsigned char hdr[80];
static uint32_t mid[8];
static volatile int found = 0;
static volatile uint32_t result;
static int nthreads;

/* Doppelter SHA-256 des Headers mit Nonce n; Ergebnis als 32 Bytes (wie SHA256()). */
static inline void dsha_nonce(uint32_t n, unsigned char out[32]) {
    uint8_t b2[64] = {0}, b3[64] = {0};
    uint32_t s[8];
    memcpy(b2, hdr + 64, 12);
    b2[12] = n; b2[13] = n >> 8; b2[14] = n >> 16; b2[15] = n >> 24;
    b2[16] = 0x80; b2[62] = 0x02; b2[63] = 0x80;          /* Laenge 640 Bit */
    memcpy(s, mid, 32);
    compress(s, b2);
    for (int i = 0; i < 8; i++) { b3[4*i] = s[i] >> 24; b3[4*i+1] = s[i] >> 16; b3[4*i+2] = s[i] >> 8; b3[4*i+3] = s[i]; }
    b3[32] = 0x80; b3[62] = 0x01; b3[63] = 0x00;          /* Laenge 256 Bit */
    memcpy(s, IV, 32);
    compress(s, b3);
    for (int i = 0; i < 8; i++) { out[4*i] = s[i] >> 24; out[4*i+1] = s[i] >> 16; out[4*i+2] = s[i] >> 8; out[4*i+3] = s[i]; }
}

static void *work(void *arg) {
    unsigned char h[32];
    for (uint64_t n = (uintptr_t)arg; n <= 0xffffffffULL && !found; n += nthreads) {
        dsha_nonce((uint32_t)n, h);
        if (!h[31] && !h[30] && !h[29] && !h[28]) { result = (uint32_t)n; found = 1; }
    }
    return NULL;
}

static void openssl_dsha(const unsigned char *in, size_t len, unsigned char out[32]) {
    unsigned char t[32];
    EVP_Digest(in, len, t, NULL, EVP_sha256(), NULL);
    EVP_Digest(t, 32, out, NULL, EVP_sha256(), NULL);
}

int main(int argc, char **argv) {
    if (argc < 3 || strlen(argv[1]) != 160) { fprintf(stderr, "usage: header_hex threads\n"); return 2; }
    for (int i = 0; i < 80; i++) sscanf(argv[1] + 2 * i, "%2hhx", &hdr[i]);
    nthreads = atoi(argv[2]);
    if (nthreads < 1 || nthreads > 256) nthreads = 1;
    memcpy(mid, IV, 32);
    compress(mid, hdr);
    /* Selbsttest gegen OpenSSL */
    for (uint32_t n = 0; n < 1000; n += 37) {
        unsigned char a[32], b[32], h[80];
        memcpy(h, hdr, 80);
        h[76] = n; h[77] = n >> 8; h[78] = n >> 16; h[79] = n >> 24;
        dsha_nonce(n, a);
        openssl_dsha(h, 80, b);
        if (memcmp(a, b, 32)) { fprintf(stderr, "Selbsttest fehlgeschlagen\n"); return 3; }
    }
    pthread_t th[256];
    for (int i = 0; i < nthreads; i++) pthread_create(&th[i], NULL, work, (void *)(uintptr_t)i);
    for (int i = 0; i < nthreads; i++) pthread_join(th[i], NULL);
    if (!found) return 1;
    printf("%u\n", result);
    return 0;
}
