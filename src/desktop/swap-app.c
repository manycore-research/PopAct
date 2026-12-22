// Darwin's atomic directory exchange keeps the installed app intact on failure.
#include <stdio.h>

int main(int argc, char **argv) {
    if (argc != 3) return 2;
    if (renamex_np(argv[1], argv[2], RENAME_SWAP) == 0) return 0;
    perror("Could not replace the installed app");
    return 1;
}
