// Gives pages of a running process other physical frames under the same addresses.
//
//   frames move <pid> none|code|data     stop it, copy, put the copies in place
//   frames move <pid> <from>-<to>        the same for one range of addresses (hex)
//   frames move <pid> data back          taken away and put back: the same frames, no TLB entry left
//   frames move <pid> data half <seed>   about half of it, by blocks of four pages, and the list
//   frames move <pid> data list          and the frames of all resident data, the stack with it
//   frames waiting <command> ...         run a command whose loads wait for earlier stores
//
// Linux on x64, as root. `move` prints the pages it moved, how many of them have
// another frame now, and the frames of all resident code.
#define _GNU_SOURCE
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/syscall.h>
#include <sys/user.h>
#include <sys/wait.h>
#include <unistd.h>

#define PAGE 4096UL
#define RUN 1024UL
static int mem, map;
static pid_t pid;
static struct user_regs_struct saved;
static int came;

static void die(const char *what) { perror(what); exit(1); }
static uint64_t frame(uint64_t at) {
  uint64_t e = 0;
  if (pread(map, &e, 8, at / PAGE * 8) != 8 || !(e >> 63)) return 0;
  return e & ((1UL << 55) - 1);
}
/** A system call made by the stopped thread itself, which stands just after one. */
static long call(long nr, long a, long b, long c, long d, long e, long f) {
  struct user_regs_struct r = saved;
  r.rax = nr; r.rdi = a; r.rsi = b; r.rdx = c; r.r10 = d; r.r8 = e; r.r9 = f;
  r.rip = saved.rip - 2; r.orig_rax = -1;
  const unsigned long at = r.rip;
  // A signal stops it before the call is made: the signal is kept, the call made again.
  do {
    int s;
    if (ptrace(PTRACE_SETREGS, pid, 0, &r)) die("setregs");
    if (ptrace(PTRACE_SINGLESTEP, pid, 0, 0)) die("step");
    if (waitpid(pid, &s, __WALL) < 0 || !WIFSTOPPED(s)) die("wait");
    if (WSTOPSIG(s) != SIGTRAP && WSTOPSIG(s) != SIGSTOP) came = WSTOPSIG(s);
    if (ptrace(PTRACE_GETREGS, pid, 0, &r)) die("getregs");
  } while (r.rip == at);
  return r.rax;
}
static struct { uint64_t from, to; int prot, kind; } *areas;
static int count;
static void read_areas(void) {
  char name[64], line[1024];
  snprintf(name, sizeof name, "/proc/%d/maps", pid);
  FILE *f = fopen(name, "r");
  if (!f) die("maps");
  areas = malloc(sizeof *areas * 70000);
  while (fgets(line, sizeof line, f) && count < 70000) {
    uint64_t from, to; char p[5]; int at = 0;
    if (sscanf(line, "%lx-%lx %4s %*s %*s %*s %n", &from, &to, p, &at) < 3) continue;
    char *path = line + at; path[strcspn(path, "\n")] = 0;
    if (p[3] != 'p' || p[0] != 'r' || (*path && strncmp(path, "[anon", 5) && strcmp(path, "[stack]") && strcmp(path, "[heap]"))) continue;
    int prot = PROT_READ | (p[1] == 'w' ? PROT_WRITE : 0) | (p[2] == 'x' ? PROT_EXEC : 0);
    if (prot == PROT_READ) continue;
    areas[count].from = from; areas[count].to = to; areas[count].prot = prot;
    areas[count++].kind = *path == '[' && path[1] != 'a' ? 's' : prot & PROT_EXEC ? 'c' : 'd';
  }
  fclose(f);
}
/** Whether a page is in the half of this seed; the analysis computes it again. */
static int chosen(uint64_t page, uint64_t seed) {
  uint64_t x = (page >> 2) * 0x9e3779b97f4a7c15UL + seed * 0xbf58476d1ce4e5b9UL;
  x ^= x >> 29; x *= 0x94d049bb133111ebUL; x ^= x >> 32;
  return x & 1;
}
int main(int argc, char **argv) {
  if (argc > 2 && !strcmp(argv[1], "waiting")) {
    int bad = prctl(PR_SET_SPECULATION_CTRL, PR_SPEC_STORE_BYPASS, PR_SPEC_DISABLE, 0, 0);
    fprintf(stderr, "WAITING %s, state %d\n", bad ? strerror(errno) : "set", prctl(PR_GET_SPECULATION_CTRL, PR_SPEC_STORE_BYPASS, 0, 0, 0));
    if (bad) return 1;
    execvp(argv[2], argv + 2);
    die("exec");
  }
  if (argc < 4 || strcmp(argv[1], "move")) return 2;
  pid = atoi(argv[2]);
  uint64_t lo = 0, hi = ~0UL;
  int kind = argv[3][0] == 'n' ? 'n' : !strcmp(argv[3], "code") ? 'c' : !strcmp(argv[3], "data") ? 'd' : 'r';
  if (kind == 'r' && sscanf(argv[3], "%lx-%lx", &lo, &hi) != 2) return 2;
  char name[64];
  snprintf(name, sizeof name, "/proc/%d/mem", pid);
  if ((mem = open(name, O_RDWR)) < 0) die("mem");
  snprintf(name, sizeof name, "/proc/%d/pagemap", pid);
  if ((map = open(name, O_RDONLY)) < 0) die("pagemap");

  snprintf(name, sizeof name, "/proc/%d/task", pid);
  DIR *dir = opendir(name);
  if (!dir) die("task");
  pid_t threads[256]; int n = 0;
  for (struct dirent *e; (e = readdir(dir)) && n < 256;) if (e->d_name[0] != '.') threads[n++] = atoi(e->d_name);
  for (int i = 0; i < n; i++) {
    int s;
    if (ptrace(PTRACE_SEIZE, threads[i], 0, 0) || ptrace(PTRACE_INTERRUPT, threads[i], 0, 0)) die("seize");
    if (waitpid(threads[i], &s, __WALL) < 0) die("waitpid");
  }
  if (ptrace(PTRACE_GETREGS, pid, 0, &saved)) die("getregs");
  unsigned char insn[2];
  if (pread(mem, insn, 2, saved.rip - 2) != 2 || insn[0] != 0x0f || insn[1] != 0x05) { fprintf(stderr, "not in a system call\n"); return 3; }

  int back = argc > 4 && !strcmp(argv[4], "back"), list = argc > 4 && !back, half = argc > 5;
  const uint64_t seed = half ? strtoull(argv[5], 0, 10) : 0;
  read_areas();
  static char copy[RUN * PAGE];
  static uint64_t old[RUN];
  long moved = 0, other = 0;
  for (int i = 0; i < count; i++) {
    if (areas[i].kind == 's' || (areas[i].kind != kind && kind != 'r')) continue;
    for (uint64_t at = areas[i].from; at < areas[i].to;) {
      if (at < lo) { at = lo < areas[i].to ? lo & -PAGE : areas[i].to; continue; }
      if (at >= hi) break;
      uint64_t k = 0;
      // A reserved area is large and nearly empty: its table is read in blocks.
      static uint64_t table[RUN];
      long got = pread(map, table, sizeof table, at / PAGE * 8) / 8;
      if (got <= 0) break;
      while (k < (uint64_t)got && at + k * PAGE < areas[i].to && !(table[k] >> 63)) k++;
      if (k) { at += k * PAGE; continue; }
      while (k < (uint64_t)got && at + k * PAGE < areas[i].to && at + k * PAGE < hi && table[k] >> 63) { old[k] = table[k] & ((1UL << 55) - 1); k++; }
      if (half) {
        if (!chosen(at / PAGE, seed)) { at += PAGE; continue; }
        uint64_t same = 1;
        while (same < k && chosen(at / PAGE + same, seed)) same++;
        k = same;
      }
      uint64_t size = k * PAGE;
      if (back) {
        long away = call(SYS_mmap, 0, size, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
        if (away < 0 && away > -4096) { errno = -away; die("mmap"); }
        long gone = call(SYS_mremap, at, size, size, MREMAP_MAYMOVE | MREMAP_FIXED, away, 0);
        if (gone != away) { errno = -gone; die("mremap away"); }
        long here = call(SYS_mremap, away, size, size, MREMAP_MAYMOVE | MREMAP_FIXED, at, 0);
        if (here != (long)at) { errno = -here; die("mremap back"); }
        moved += k;
        for (uint64_t j = 0; j < k; j++) other += frame(at + j * PAGE) != old[j];
        at += size;
        continue;
      }
      if (pread(mem, copy, size, at) != (long)size) die("read");
      long tmp = call(SYS_mmap, 0, size, areas[i].prot, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
      if (tmp < 0 && tmp > -4096) { errno = -tmp; die("mmap"); }
      if (pwrite(mem, copy, size, tmp) != (long)size) die("write");
      long put = call(SYS_mremap, tmp, size, size, MREMAP_MAYMOVE | MREMAP_FIXED, at, 0);
      if (put != (long)at) { errno = -put; die("mremap"); }
      moved += k;
      for (uint64_t j = 0; j < k; j++) other += frame(at + j * PAGE) != old[j];
      at += size;
    }
  }
  printf("moved %ld other %ld %s", moved, other, list ? "data" : "code");
  for (int i = 0; i < count; i++) {
    if (list ? areas[i].kind == 'c' : areas[i].kind != 'c') continue;
    static uint64_t table[RUN];
    for (uint64_t at = areas[i].from; at < areas[i].to; at += RUN * PAGE) {
      long got = pread(map, table, sizeof table, at / PAGE * 8) / 8;
      for (long j = 0; j < got && at + j * PAGE < areas[i].to; j++) if (table[j] >> 63) printf(" %lx:%lx", at / PAGE + j, table[j] & ((1UL << 55) - 1));
    }
  }
  printf("\n");
  if (ptrace(PTRACE_SETREGS, pid, 0, &saved)) die("restore");
  for (int i = 0; i < n; i++) ptrace(PTRACE_DETACH, threads[i], 0, threads[i] == pid ? (long)came : 0L);
  return 0;
}
