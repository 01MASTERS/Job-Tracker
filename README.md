<div align="center">
  <h1>🚀 Job Application Tracker</h1>
  <p>An intelligent, privacy-first browser extension and local backend that automatically tracks your job applications across any ATS platform.</p>
</div>

---

## 📖 Overview

Keeping track of job applications is tedious. You apply on Workday, Greenhouse, Lever, and dozens of bespoke company portals, and then you have to manually copy-paste the details into a spreadsheet. 

**Job Application Tracker** solves this by living in your browser and automatically detecting when you submit a job application. It silently captures the job details, extracts the relevant metadata using a local or cloud LLM, and organizes them in a beautiful, unified dashboard.

## ✨ Features

- **🎯 Universal ATS Support:** Works out of the box with Workday, Greenhouse, Lever, Ashby, BambooHR, iCIMS, and hundreds of custom company career pages.
- **🧠 LLM-Powered Extraction:** Understands unstructured job descriptions, extracting company, role, location, salary, experience, and job type with high accuracy.
- **📊 Confidence Engine:** Intelligently combines signals (URL changes, DOM mutations, confirmation banners) to score how likely it is you just submitted an application.
- **🕵️ Privacy First:** All data is stored in a local SQLite database. You own your application history.
- **💅 Beautiful UI:** A modern, dark-themed extension popup to review, edit, and confirm your tracked applications.

---

## 🤖 Why Use an LLM?

Traditional scraping relies on hardcoded CSS selectors or regular expressions. This approach fails spectacularly in the recruiting space for several reasons:

1. **Infinite Fragmentation:** There are dozens of major ATS providers, and companies frequently build bespoke career pages. Maintaining parsers for all of them is impossible.
2. **Unstructured Data:** Job descriptions are just massive blocks of text. A salary might be listed as `$100k-$120k`, `100,000 to 120,000 USD`, or hidden in a paragraph like *"Compensation for this role starts at 100k"*.
3. **Dynamic Single Page Apps (SPAs):** Modern ATS platforms often use complex React/Vue frontends that obfuscate data and use unpredictable class names.

**The LLM Solution:**
Instead of fighting the DOM, we pass the raw, unstructured text of the page to an LLM. The LLM can contextually understand the page exactly like a human would. It effortlessly identifies the **Company**, **Role**, **Salary**, **Experience Required**, and the core **Job Description**, regardless of how the company chose to format their website.

By plugging in any LLM (Gemini, OpenAI, or a local Ollama model), the extension instantly becomes compatible with *every job board on the internet*.

---

## 🏗️ Architecture

The project is split into two lightweight components:

### 1. Browser Extension (Frontend)
- **`background.js`**: Listens for navigation events and SPA history state changes. Relays signals to the backend.
- **`content.js`**: Injected into job application flows. Watches for form submissions and DOM confirmation banners (e.g., *"Thank you for applying!"*).
- **`popup`**: A sleek React-like vanilla JS interface to view your pending, confirmed, and ignored applications.

### 2. FastAPI + SQLite (Backend)
- **API Endpoints**: Receives signals from the browser extension and emails.
- **LLM Extractor**: Processes raw page text to extract structured metadata.
- **Confidence Engine**: Scores incoming signals. Multiple weak signals (e.g., a form submit + a confirmation banner) stack to create a high-confidence application event.
- **Fuzzy Deduplication**: Intelligently prevents duplicate entries if you refresh a page or trigger manual extraction.

---

## 🚀 Getting Started

### Prerequisites
- Python 3.10+
- Google Chrome or Chromium-based browser
- An API key for your LLM of choice (Gemini, OpenAI, or a local Ollama instance)

### 1. Start the Backend
```bash
cd backend
pip install -r requirements.txt

# Create a .env file and add your LLM API key
# Example: GEMINI_API_KEY=your_key_here

uvicorn main:app --reload --port 8787
```

### 2. Install the Extension
1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer Mode** (top right corner).
3. Click **Load unpacked** and select the `extension/` folder in this repository.

### 3. Usage
- Browse to any job board and apply normally.
- When you submit, the extension badge will light up if it detects a high-confidence application.
- Click the extension icon to review the automatically extracted details!
- Missed a job? Click the **Add Job** button on any posting to manually trigger the LLM extraction.

---

## 🛠️ Configuration

Configure your LLM provider in `backend/.env`:

```ini
# Choose between: gemini, openai, ollama, none
LLM_PROVIDER=gemini

# For Gemini
GEMINI_API_KEY=your_gemini_key
GEMINI_MODEL=gemini-2.5-flash

# For OpenAI
OPENAI_API_KEY=your_openai_key
OPENAI_MODEL=gpt-3.5-turbo

# For Local Ollama
OLLAMA_URL=http://localhost:11434/api/generate
OLLAMA_MODEL=gemma3:4b
```
