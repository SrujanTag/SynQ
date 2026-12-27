export const LANGUAGES = [
  { key: "cpp", label: "C++", monacoId: "cpp", file: "main.cpp" },
  { key: "python", label: "Python", monacoId: "python", file: "main.py" },
  { key: "javascript", label: "JavaScript", monacoId: "javascript", file: "main.js" },
  { key: "java", label: "Java", monacoId: "java", file: "Main.java" },
];

export const STARTER_CODE = {
  cpp: `#include <iostream>
using namespace std;

int main() {
    cout << "Hello from SynQ!" << endl;
    return 0;
}
`,
  python: `def greet(name: str) -> str:
    return f"Hello from SynQ, {name}!"

if __name__ == "__main__":
    print(greet("developer"))
`,
  javascript: `function greet(name) {
  return \`Hello from SynQ, \${name}!\`;
}

console.log(greet("developer"));
`,
  java: `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello from SynQ!");
    }
}
`,
};

export const CURSOR_PALETTE = [
  "#3B82F6",
  "#10B981",
  "#F59E0B",
  "#EC4899",
  "#8B5CF6",
  "#06B6D4",
  "#F97316",
  "#14B8A6",
];

export function pickUserColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return CURSOR_PALETTE[Math.abs(hash) % CURSOR_PALETTE.length];
}
