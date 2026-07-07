import fetch from "node-fetch";

async function test() {
  const apiUrl = "https://snapdouyinofngoc.vercel.app/api/parse";
  console.log("Sending POST request to:", apiUrl);
  try {
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ url: "https://v.douyin.com/lldw9xY0Xmc/" })
    });

    console.log("Status:", res.status);
    console.log("Headers:", [...res.headers.entries()]);
    const text = await res.text();
    console.log("Response Body:", text);
  } catch (err) {
    console.error("Error connecting to Vercel API:", err);
  }
}

test();
