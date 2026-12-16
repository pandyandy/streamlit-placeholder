import os
from typing import Optional, Tuple

import pandas as pd
import streamlit as st
from keboola_streamlit import KeboolaStreamlit, get_app_user_key, get_workspace

TABLE_ID = "in.c-archive.archive1"
BUCKET_ID, TABLE_NAME = TABLE_ID.rsplit(".", 1)
TABLE_REF = f'"{BUCKET_ID}"."{TABLE_NAME}"'

st.set_page_config(page_title="Streamlit Placeholder", page_icon="🧪", layout="wide")

# KBC_URL is injected by the data-app runtime. With Storage Access enabled the
# runtime also injects KBC_TOKEN, which can use the app's workspace; fall back to
# the bucket-scoped STORAGE_API_TOKEN secret otherwise.
token_name = "KBC_TOKEN" if os.environ.get("KBC_TOKEN") else "STORAGE_API_TOKEN"
keboola = KeboolaStreamlit(root_url=os.environ["KBC_URL"], token=os.environ[token_name])


def run_query(sql: str) -> pd.DataFrame:
    # The library shows the error in the app and returns None when a query fails
    df = keboola.query_service_execute_query(sql, convert_types=False)
    if df is None:
        # Streamlit does not cache an exception, so a failed query is not kept for 10 minutes
        raise RuntimeError("The query failed.")
    return df


# Row-level security returns different rows to each signed-in user, and st.cache_data is shared by
# all users of the app: the user argument keys the cache per user (it must not start with "_").
@st.cache_data(ttl=600, show_spinner="Querying Keboola Query Service…")
def load_table(user: Optional[Tuple[str, str]]) -> pd.DataFrame:
    columns = run_query(f"SELECT * FROM {TABLE_REF} LIMIT 0").columns
    # Storage's internal column is managed by Keboola, not the user
    columns = [col for col in columns if col != "_timestamp"]
    # Query Service returns typed values in raw form (a DATE as days since 1970), so let Snowflake
    # render every column as text. Snowflake casts these strings back when they are used in SQL.
    select = ", ".join(f'TO_VARCHAR("{col}") AS "{col}"' for col in columns)
    return run_query(f"SELECT {select} FROM {TABLE_REF}").reset_index(drop=True)


def is_empty(value) -> bool:
    return value is None or value == "" or (isinstance(value, float) and pd.isna(value))


def sql_value(value) -> str:
    """Render a cell as a SQL literal (Query Service has no bind parameters)."""
    if is_empty(value):
        return "NULL"
    return "'" + str(value).replace("'", "''") + "'"


def row_condition(row: pd.Series) -> str:
    # The table has no primary key, so a row is identified by all its original values
    return " AND ".join(
        f'"{col}" IS NULL' if is_empty(row[col]) else f'"{col}" = {sql_value(row[col])}' for col in row.index
    )


def build_statements(df: pd.DataFrame, changes: dict) -> list[str]:
    statements = []
    for idx, edits in changes.get("edited_rows", {}).items():
        assignments = ", ".join(f'"{col}" = {sql_value(val)}' for col, val in edits.items())
        statements.append(f"UPDATE {TABLE_REF} SET {assignments} WHERE {row_condition(df.iloc[int(idx)])}")
    for idx in changes.get("deleted_rows", []):
        statements.append(f"DELETE FROM {TABLE_REF} WHERE {row_condition(df.iloc[int(idx)])}")
    for row in changes.get("added_rows", []):
        cols = ", ".join(f'"{col}"' for col in df.columns)
        values = ", ".join(sql_value(row.get(col)) for col in df.columns)
        statements.append(f"INSERT INTO {TABLE_REF} ({cols}) VALUES ({values})")
    return statements


st.title("🧪 Streamlit Placeholder")
st.caption(f"Table: `{TABLE_ID}` via Query Service · token: `{token_name}`")

user = get_app_user_key()

with st.expander("Runtime environment"):
    for var in ["KBC_URL", "KBC_TOKEN", "QUERY_SERVICE_URL", "BRANCH_ID", "WORKSPACE_ID", "KBC_WORKSPACE_MANIFEST_PATH"]:
        st.write(f"`{var}`: {'set' if os.environ.get(var) else 'not set'}")
    try:
        st.write(f"Governed by row-level security: `{get_workspace().governed}`")
    except Exception as e:
        st.write(f"Workspace: not readable ({e})")
    # The value a row policy's "subjects" list needs to select this user
    st.write("Your row-level security subject:", f"`{user[0]}|{user[1]}`" if user else "no signed-in user")
    # Values that sign a user in are masked, so a screenshot of the page does not leak them
    secret_markers = ("token", "cookie", "authorization", "secret")
    headers = {
        name: (f"***{value[-4:]}" if any(m in name.lower() for m in secret_markers) else value)
        for name, value in sorted(st.context.headers.items())
    }
    st.write("Request headers:")
    st.json(headers)

try:
    df = load_table(user)
except Exception as e:
    st.error(f"Query failed: {e}")
    st.stop()

if "saved_message" in st.session_state:
    st.success(st.session_state.pop("saved_message"))
    with st.expander("Result of each statement", expanded=True):
        for statement, result in st.session_state.pop("save_results", []):
            st.code(statement, language="sql")
            st.dataframe(result, hide_index=True)

st.write(f"{len(df):,} rows × {len(df.columns)} columns · edit cells, add rows at the bottom, or select rows and delete them")

# A new key after each save resets the editor to the freshly queried data
editor_key = f"editor_{st.session_state.get('editor_version', 0)}"
st.data_editor(df, key=editor_key, num_rows="dynamic", hide_index=True, width="stretch")

statements = build_statements(df, st.session_state.get(editor_key, {}))

if statements:
    with st.expander(f"Pending changes: {len(statements)} SQL statement(s)", expanded=True):
        st.code(";\n".join(statements) + ";", language="sql")

save_col, discard_col = st.columns([1, 6])
if save_col.button("Save changes", type="primary", disabled=not statements):
    # Query Service takes one statement per call here, so the statements run one after another, not in
    # one transaction: on a failure the earlier ones stay saved and the rest are not run.
    results = []
    with st.spinner("Saving through Query Service…"):
        for statement in statements:
            # return_df=False returns the number of affected rows and refreshes the Storage metadata
            rows = keboola.query_service_execute_query(statement, return_df=False)
            if rows is None:
                break
            results.append((statement, pd.DataFrame({"rows affected": [rows]})))
    if len(results) < len(statements):
        st.error(f"Saved {len(results)} of {len(statements)} statement(s); the rest were not run.")
    if results:
        st.session_state["save_results"] = results
        st.session_state["saved_message"] = f"Query Service ran {len(results)} statement(s)."
        st.session_state["editor_version"] = st.session_state.get("editor_version", 0) + 1
        load_table.clear()
        if len(results) == len(statements):
            st.rerun()
if discard_col.button("Discard", disabled=not statements):
    st.session_state["editor_version"] = st.session_state.get("editor_version", 0) + 1
    st.rerun()
