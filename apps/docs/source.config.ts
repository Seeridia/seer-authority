import { defineConfig } from "fumadocs-mdx/config";

export default defineConfig({
  mdxOptions: {
    rehypeCodeOptions: {
      icon: false,
      transformers: [{
        name: "language-label",
        pre(node) {
          node.properties["data-language"] = this.options.lang;
        },
      }],
    },
  },
});
