/* Nur fuer den regtest-Test: sucht zu einem 80-Byte-Header eine Nonce, deren Hash
 * mindestens Schwierigkeit 1 hat (32 fuehrende Null-Bits). ckpool verlangt fuer einen
 * Block mindestens Schwierigkeit 1, auch wenn das regtest-Ziel viel leichter ist.
 * Die gefundene Nonce wird danach ganz normal ueber die Werkbank eingegeben.
 *   gcc -O3 -pthread nonce_search.c -lcrypto -o nonce_search
 *   ./nonce_search <header_hex> <threads>   -> gibt die Nonce (dezimal) aus oder Exit 1 */
#define OPENSSL_SUPPRESS_DEPRECATED
#include <openssl/sha.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static unsigned char hdr[80];
static SHA256_CTX mid;
static volatile int found = 0;
static volatile uint32_t result;
static int nthreads;

static void *work(void *arg) {
    uint64_t t = (uint64_t)(uintptr_t)arg;
    unsigned char tail[16], h1[32], h2[32];
    memcpy(tail, hdr + 64, 16);
    for (uint64_t n = t; n <= 0xffffffffULL && !found; n += nthreads) {
        uint32_t v = (uint32_t)n;
        tail[12] = v; tail[13] = v >> 8; tail[14] = v >> 16; tail[15] = v >> 24;
        SHA256_CTX c = mid;
        SHA256_Update(&c, tail, 16);
        SHA256_Final(h1, &c);
        SHA256(h1, 32, h2);
        if (!h2[31] && !h2[30] && !h2[29] && !h2[28]) { result = v; found = 1; }
    }
    return NULL;
}

int main(int argc, char **argv) {
    if (argc < 3 || strlen(argv[1]) != 160) { fprintf(stderr, "usage: header_hex threads\n"); return 2; }
    for (int i = 0; i < 80; i++) sscanf(argv[1] + 2 * i, "%2hhx", &hdr[i]);
    nthreads = atoi(argv[2]);
    SHA256_Init(&mid);
    SHA256_Update(&mid, hdr, 64);
    pthread_t th[256];
    for (int i = 0; i < nthreads; i++) pthread_create(&th[i], NULL, work, (void *)(uintptr_t)i);
    for (int i = 0; i < nthreads; i++) pthread_join(th[i], NULL);
    if (!found) return 1;
    printf("%u\n", result);
    return 0;
}
