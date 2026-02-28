# Orpheus-FASTAPI by Lex-au
# https://github.com/Lex-au/Orpheus-FastAPI
# Description: Main FastAPI server for Orpheus Text-to-Speech

import os
import time
import asyncio
from datetime import datetime
from typing import List, Optional
from dotenv import load_dotenv
import base64

# Function to ensure .env file exists
def ensure_env_file_exists():
    """Create a .env file from defaults and OS environment variables"""
    if not os.path.exists(".env") and os.path.exists(".env.example"):
        try:
            # 1. Create default env dictionary from .env.example
            default_env = {}
            with open(".env.example", "r") as example_file:
                for line in example_file:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        key = line.split("=")[0].strip()
                        default_env[key] = line.split("=", 1)[1].strip()

            # 2. Override defaults with Docker environment variables if they exist
            final_env = default_env.copy()
            for key in default_env:
                if key in os.environ:
                    final_env[key] = os.environ[key]

            # 3. Write dictionary to .env file in env format
            with open(".env", "w") as env_file:
                for key, value in final_env.items():
                    env_file.write(f"{key}={value}\n")
                    
            print("✅ Created default .env file from .env.example and environment variables.")
        except Exception as e:
            print(f"⚠️ Error creating default .env file: {e}")

# Ensure .env file exists before loading environment variables
ensure_env_file_exists()

# Load environment variables from .env file
load_dotenv(override=True)

from fastapi import FastAPI, Request, Form, HTTPException, Depends
from fastapi.responses import HTMLResponse, FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel
import json

from tts_engine import generate_speech_from_api, AVAILABLE_VOICES, DEFAULT_VOICE, VOICE_TO_LANGUAGE, AVAILABLE_LANGUAGES

# Create FastAPI app
app = FastAPI(
    title="Orpheus-FASTAPI",
    description="High-performance Text-to-Speech server using Orpheus-FASTAPI",
    version="1.0.0"
)

# We'll use FastAPI's built-in startup complete mechanism
# The log message "INFO:     Application startup complete." indicates
# that the application is ready

# Ensure directories exist
os.makedirs("outputs", exist_ok=True)
os.makedirs("static", exist_ok=True)
os.makedirs("sessions", exist_ok=True)

# Mount directories for serving files
app.mount("/outputs", StaticFiles(directory="outputs"), name="outputs")
app.mount("/static", StaticFiles(directory="static"), name="static")

# Setup templates
templates = Jinja2Templates(directory="templates")

# API models
class SpeechRequest(BaseModel):
    input: str
    model: str = "orpheus"
    voice: str = DEFAULT_VOICE
    response_format: str = "wav"
    speed: float = 1.0

class APIResponse(BaseModel):
    status: str
    voice: str
    output_file: str
    generation_time: float

# OpenAI-compatible API endpoint
@app.post("/v1/audio/speech")
async def create_speech_api(request: SpeechRequest):
    """
    Generate speech from text using the Orpheus TTS model.
    Compatible with OpenAI's /v1/audio/speech endpoint.
    
    For longer texts (>1000 characters), batched generation is used
    to improve reliability and avoid truncation issues.
    """
    if not request.input:
        raise HTTPException(status_code=400, detail="Missing input text")
    
    # Generate unique filename
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    output_path = f"outputs/{request.voice}_{timestamp}.wav"
    
    # Check if we should use batched generation
    use_batching = len(request.input) > 1000
    if use_batching:
        print(f"Using batched generation for long text ({len(request.input)} characters)")
    
    # Generate speech with automatic batching for long texts
    start = time.time()
    generate_speech_from_api(
        prompt=request.input,
        voice=request.voice,
        output_file=output_path,
        use_batching=use_batching,
        max_batch_chars=1000  # Process in ~1000 character chunks (roughly 1 paragraph)
    )
    end = time.time()
    generation_time = round(end - start, 2)
    
    # Return audio file
    return FileResponse(
        path=output_path,
        media_type="audio/wav",
        filename=f"{request.voice}_{timestamp}.wav"
    )

@app.get("/v1/audio/voices")
async def list_voices():
    """Return list of available voices"""
    if not AVAILABLE_VOICES or len(AVAILABLE_VOICES) == 0:
        raise HTTPException(status_code=404, detail="No voices available")
    return JSONResponse(
        content={
            "status": "ok",
            "voices": AVAILABLE_VOICES
        }
    )

# Legacy API endpoint for compatibility
@app.post("/speak")
async def speak(request: Request):
    """Legacy endpoint for compatibility with existing clients"""
    data = await request.json()
    text = data.get("text", "")
    voice = data.get("voice", DEFAULT_VOICE)

    if not text:
        return JSONResponse(
            status_code=400, 
            content={"error": "Missing 'text'"}
        )

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    output_path = f"outputs/{voice}_{timestamp}.wav"
    
    # Check if we should use batched generation for longer texts
    use_batching = len(text) > 1000
    if use_batching:
        print(f"Using batched generation for long text ({len(text)} characters)")
    
    # Generate speech with batching for longer texts
    start = time.time()
    generate_speech_from_api(
        prompt=text, 
        voice=voice, 
        output_file=output_path,
        use_batching=use_batching,
        max_batch_chars=1000
    )
    end = time.time()
    generation_time = round(end - start, 2)

    return JSONResponse(content={
        "status": "ok",
        "voice": voice,
        "output_file": output_path,
        "generation_time": generation_time
    })

# Web UI routes
@app.get("/", response_class=HTMLResponse)
async def root(request: Request):
    """Redirect to web UI"""
    return templates.TemplateResponse(
        "tts.html",
        {
            "request": request,
            "voices": AVAILABLE_VOICES,
            "DEFAULT_VOICE": DEFAULT_VOICE,
            "VOICE_TO_LANGUAGE": VOICE_TO_LANGUAGE,
            "AVAILABLE_LANGUAGES": AVAILABLE_LANGUAGES
        }
    )

@app.get("/web/", response_class=HTMLResponse)
async def web_ui(request: Request):
    """Main web UI for TTS generation"""
    # Get current config for the Web UI
    config = get_current_config()
    return templates.TemplateResponse(
        "tts.html",
        {
            "request": request,
            "voices": AVAILABLE_VOICES,
            "DEFAULT_VOICE": DEFAULT_VOICE,
            "config": config,
            "VOICE_TO_LANGUAGE": VOICE_TO_LANGUAGE,
            "AVAILABLE_LANGUAGES": AVAILABLE_LANGUAGES
        }
    )

@app.get("/get_config")
async def get_config():
    """Get current configuration from .env file or defaults"""
    config = get_current_config()
    return JSONResponse(content=config)

@app.post("/save_config")
async def save_config(request: Request):
    """Save configuration to .env file"""
    data = await request.json()
    
    # Convert values to proper types
    for key, value in data.items():
        if key in ["ORPHEUS_MAX_TOKENS", "ORPHEUS_API_TIMEOUT", "ORPHEUS_PORT", "ORPHEUS_SAMPLE_RATE"]:
            try:
                data[key] = str(int(value))
            except (ValueError, TypeError):
                pass
        elif key in ["ORPHEUS_TEMPERATURE", "ORPHEUS_TOP_P"]:  # Removed ORPHEUS_REPETITION_PENALTY since it's hardcoded now
            try:
                data[key] = str(float(value))
            except (ValueError, TypeError):
                pass
    
    # Write configuration to .env file
    with open(".env", "w") as f:
        for key, value in data.items():
            f.write(f"{key}={value}\n")
    
    return JSONResponse(content={"status": "ok", "message": "Configuration saved successfully. Restart server to apply changes."})

@app.post("/restart_server")
async def restart_server():
    """Restart the server by touching a file that triggers Uvicorn's reload"""
    import threading

    def touch_restart_file():
        # Wait a moment to let the response get back to the client
        time.sleep(0.5)

        # Create or update restart.flag file to trigger reload
        restart_file = "restart.flag"
        with open(restart_file, "w") as f:
            f.write(str(time.time()))

        print("🔄 Restart flag created, server will reload momentarily...")

    # Start the touch operation in a separate thread
    threading.Thread(target=touch_restart_file, daemon=True).start()

    # Return success response
    return JSONResponse(content={"status": "ok", "message": "Server is restarting. Please wait a moment..."})

# Session management endpoints
def load_session_order():
    """Load session order from file"""
    order_file = os.path.join("sessions", ".session_order")
    if os.path.exists(order_file):
        try:
            with open(order_file, "r") as f:
                return json.load(f)
        except:
            return []
    return []

def save_session_order_to_file(order):
    """Save session order to file"""
    order_file = os.path.join("sessions", ".session_order")
    try:
        with open(order_file, "w") as f:
            json.dump(order, f)
        return True
    except Exception as e:
        print(f"Error saving session order: {e}")
        return False

@app.get("/sessions")
async def list_sessions():
    """List all saved sessions"""
    try:
        session_files = [f for f in os.listdir("sessions") if f.endswith(".session")]
        sessions = []
        for file in session_files:
            filepath = os.path.join("sessions", file)
            # Read the file to get the original name
            try:
                with open(filepath, "r") as f:
                    session_data = json.load(f)
                    session_id = session_data.get("name", file.replace(".session", ""))
            except:
                # Fallback to filename if we can't read the file
                session_id = file.replace(".session", "")

            # Get modification time
            mtime = os.path.getmtime(filepath)
            # Store both the display name and the encoded filename
            encoded_filename = file.replace(".session", "")
            sessions.append({
                "id": session_id,
                "encoded_id": encoded_filename,
                "modified": mtime
            })

        # Load saved order
        saved_order = load_session_order()

        # Sort sessions by saved order, then by modification time for new sessions
        if saved_order:
            # Create a mapping of encoded_id to session
            session_map = {s["encoded_id"]: s for s in sessions}

            # Build ordered list based on saved order
            ordered_sessions = []
            for encoded_id in saved_order:
                if encoded_id in session_map:
                    ordered_sessions.append(session_map[encoded_id])
                    del session_map[encoded_id]

            # Add any new sessions that weren't in the saved order
            remaining = sorted(session_map.values(), key=lambda x: x["modified"], reverse=True)
            ordered_sessions.extend(remaining)

            sessions = ordered_sessions
        else:
            # Sort by modification time, newest first
            sessions.sort(key=lambda x: x["modified"], reverse=True)

        return JSONResponse(content={"status": "ok", "sessions": sessions})
    except Exception as e:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(e)})

@app.post("/sessions/save")
async def save_session(request: Request):
    """Save a session with encoded prompt"""
    try:
        data = await request.json()
        session_id = data.get("session_id")
        prompt = data.get("prompt", "")
        voice = data.get("voice", DEFAULT_VOICE)

        if not session_id:
            return JSONResponse(status_code=400, content={"status": "error", "message": "Session name is required"})

        if not session_id.strip():
            return JSONResponse(status_code=400, content={"status": "error", "message": "Session name cannot be empty"})

        if not prompt:
            return JSONResponse(status_code=400, content={"status": "error", "message": "Cannot save session with empty text"})

        # Validate session name length
        if len(session_id) > 100:
            return JSONResponse(status_code=400, content={"status": "error", "message": "Session name too long (max 100 characters)"})

        # Encode the prompt
        try:
            encoded_prompt = base64.b64encode(prompt.encode('utf-8')).decode('utf-8')
        except Exception as e:
            return JSONResponse(status_code=400, content={"status": "error", "message": f"Failed to encode prompt: {str(e)}"})

        # Encode the filename to handle special characters
        try:
            encoded_filename = base64.urlsafe_b64encode(session_id.encode('utf-8')).decode('utf-8')
        except Exception as e:
            return JSONResponse(status_code=400, content={"status": "error", "message": f"Invalid session name: {str(e)}"})

        # Save session data
        session_data = {
            "name": session_id,  # Store original name in the file
            "prompt": encoded_prompt,
            "voice": voice,
            "saved_at": datetime.now().isoformat()
        }

        filepath = os.path.join("sessions", f"{encoded_filename}.session")

        try:
            with open(filepath, "w") as f:
                json.dump(session_data, f)
        except PermissionError:
            return JSONResponse(status_code=500, content={"status": "error", "message": "Permission denied: Cannot write to sessions directory"})
        except OSError as e:
            return JSONResponse(status_code=500, content={"status": "error", "message": f"Failed to save session file: {str(e)}"})

        return JSONResponse(content={"status": "ok", "message": "Session saved successfully"})
    except json.JSONDecodeError:
        return JSONResponse(status_code=400, content={"status": "error", "message": "Invalid JSON data"})
    except Exception as e:
        return JSONResponse(status_code=500, content={"status": "error", "message": f"Unexpected error: {str(e)}"})

@app.get("/sessions/{encoded_id}")
async def load_session(encoded_id: str):
    """Load a session and decode the prompt"""
    try:
        # The encoded_id is already the base64-encoded filename
        filepath = os.path.join("sessions", f"{encoded_id}.session")

        if not os.path.exists(filepath):
            return JSONResponse(status_code=404, content={"status": "error", "message": "Session not found"})

        with open(filepath, "r") as f:
            session_data = json.load(f)

        # Decode the prompt
        decoded_prompt = base64.b64decode(session_data["prompt"]).decode('utf-8')

        return JSONResponse(content={
            "status": "ok",
            "name": session_data.get("name", "Unnamed"),
            "prompt": decoded_prompt,
            "voice": session_data.get("voice", DEFAULT_VOICE),
            "saved_at": session_data.get("saved_at")
        })
    except Exception as e:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(e)})

@app.delete("/sessions/{encoded_id}")
async def delete_session(encoded_id: str):
    """Delete a session"""
    try:
        # The encoded_id is already the base64-encoded filename
        filepath = os.path.join("sessions", f"{encoded_id}.session")

        if not os.path.exists(filepath):
            return JSONResponse(status_code=404, content={"status": "error", "message": "Session not found"})

        os.remove(filepath)

        # Update session order to remove deleted session
        saved_order = load_session_order()
        if encoded_id in saved_order:
            saved_order.remove(encoded_id)
            save_session_order_to_file(saved_order)

        return JSONResponse(content={"status": "ok", "message": "Session deleted successfully"})
    except Exception as e:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(e)})

@app.post("/sessions/reorder")
async def reorder_sessions(request: Request):
    """Save the new session order"""
    try:
        data = await request.json()
        order = data.get("order", [])

        if not isinstance(order, list):
            return JSONResponse(status_code=400, content={"status": "error", "message": "Order must be a list"})

        # Save the order
        if save_session_order_to_file(order):
            return JSONResponse(content={"status": "ok", "message": "Session order saved successfully"})
        else:
            return JSONResponse(status_code=500, content={"status": "error", "message": "Failed to save session order"})
    except Exception as e:
        return JSONResponse(status_code=500, content={"status": "error", "message": str(e)})

def get_current_config():
    """Read current configuration from .env.example and .env files"""
    # Default config from .env.example
    default_config = {}
    if os.path.exists(".env.example"):
        with open(".env.example", "r") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    key, value = line.split("=", 1)
                    default_config[key] = value
    
    # Current config from .env
    current_config = {}
    if os.path.exists(".env"):
        with open(".env", "r") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    key, value = line.split("=", 1)
                    current_config[key] = value
    
    # Merge configs, with current taking precedence
    config = {**default_config, **current_config}
    
    # Add current environment variables
    for key in config:
        env_value = os.environ.get(key)
        if env_value is not None:
            config[key] = env_value
    
    return config

@app.post("/web/", response_class=HTMLResponse)
async def generate_from_web(
    request: Request,
    text: str = Form(...),
    voice: str = Form(DEFAULT_VOICE)
):
    """Handle form submission from web UI"""
    if not text:
        return templates.TemplateResponse(
            "tts.html",
            {
                "request": request,
                "error": "Please enter some text.",
                "voices": AVAILABLE_VOICES,
                "DEFAULT_VOICE": DEFAULT_VOICE,
                "VOICE_TO_LANGUAGE": VOICE_TO_LANGUAGE,
                "AVAILABLE_LANGUAGES": AVAILABLE_LANGUAGES
            }
        )
    
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    output_path = f"outputs/{voice}_{timestamp}.wav"
    
    # Check if we should use batched generation for longer texts
    use_batching = len(text) > 1000
    if use_batching:
        print(f"Using batched generation for long text from web form ({len(text)} characters)")
    
    # Generate speech with batching for longer texts
    start = time.time()
    generate_speech_from_api(
        prompt=text, 
        voice=voice, 
        output_file=output_path,
        use_batching=use_batching,
        max_batch_chars=1000
    )
    end = time.time()
    generation_time = round(end - start, 2)
    
    return templates.TemplateResponse(
        "tts.html",
        {
            "request": request,
            "success": True,
            "text": text,
            "voice": voice,
            "output_file": output_path,
            "generation_time": generation_time,
            "voices": AVAILABLE_VOICES,
            "DEFAULT_VOICE": DEFAULT_VOICE,
            "VOICE_TO_LANGUAGE": VOICE_TO_LANGUAGE,
            "AVAILABLE_LANGUAGES": AVAILABLE_LANGUAGES
        }
    )

if __name__ == "__main__":
    import uvicorn
    
    # Check for required settings
    required_settings = ["ORPHEUS_HOST", "ORPHEUS_PORT"]
    missing_settings = [s for s in required_settings if s not in os.environ]
    if missing_settings:
        print(f"⚠️ Missing environment variable(s): {', '.join(missing_settings)}")
        print("   Using fallback values for server startup.")
    
    # Get host and port from environment variables with better error handling
    try:
        host = os.environ.get("ORPHEUS_HOST")
        if not host:
            print("⚠️ ORPHEUS_HOST not set, using 0.0.0.0 as fallback")
            host = "0.0.0.0"
    except Exception:
        print("⚠️ Error reading ORPHEUS_HOST, using 0.0.0.0 as fallback")
        host = "0.0.0.0"
        
    try:
        port = int(os.environ.get("ORPHEUS_PORT", "5005"))
    except (ValueError, TypeError):
        print("⚠️ Invalid ORPHEUS_PORT value, using 5005 as fallback")
        port = 5005
    
    print(f"🔥 Starting Orpheus-FASTAPI Server on {host}:{port}")
    print(f"💬 Web UI available at http://{host if host != '0.0.0.0' else 'localhost'}:{port}")
    print(f"📖 API docs available at http://{host if host != '0.0.0.0' else 'localhost'}:{port}/docs")
    
    # Read current API_URL for user information
    api_url = os.environ.get("ORPHEUS_API_URL")
    if not api_url:
        print("⚠️ ORPHEUS_API_URL not set. Please configure in .env file before generating speech.")
    else:
        print(f"🔗 Using LLM inference server at: {api_url}")
        
    # Include restart.flag in the reload_dirs to monitor it for changes
    extra_files = ["restart.flag"] if os.path.exists("restart.flag") else []
    
    # Start with reload enabled to allow automatic restart when restart.flag changes
    uvicorn.run("app:app", host=host, port=port, reload=True, reload_dirs=["."], reload_includes=["*.py", "*.html", "restart.flag"])
