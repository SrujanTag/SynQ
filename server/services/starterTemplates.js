import * as Y from "yjs";

export const STARTER_TEMPLATES = {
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

export function buildSeededYjsState(language) {
  const doc = new Y.Doc();
  try {
    doc.transact(() => {
      const yText = doc.getText("monaco");
      yText.insert(0, STARTER_TEMPLATES[language] || "");
      const yMeta = doc.getMap("meta");
      yMeta.set("language", language);
      yMeta.set("initialized", true);
    });
    return Buffer.from(Y.encodeStateAsUpdate(doc));
  } finally {
    doc.destroy();
  }
}
